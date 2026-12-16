import { randomInt, randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';

const OTP_EXPIRY_MS = 10 * 60 * 1000;
const LOCKOUT_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
let client;

function getCollection() {
  client ??= new MongoClient(
    process.env.DATABASE_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/dev',
    { readPreference: 'primary' }
  );
  // The dot keeps this collection outside Parse's client-accessible class names.
  return client.db().collection('opensign.emailOtp');
}

export function getOtpEmail(value) {
  return typeof value === 'string' ? value.trim() : '';
}

const normalizeEmail = value => getOtpEmail(value).toLowerCase();

async function getChallenge(collection, key, email) {
  const challenge = await collection.findOne({ _id: key });
  if (challenge) return challenge;

  // The legacy sender refreshed the OTP without setting ExpiresAt.
  let legacy;
  for (const candidate of new Set([email, normalizeEmail(email)])) {
    if (!candidate) continue;
    const query = new Parse.Query('defaultdata_Otp');
    query.equalTo('Email', candidate);
    legacy = await query.first({ useMasterKey: true });
    if (legacy) break;
  }
  if (!legacy) return;

  const expiresAt =
    legacy.get('ExpiresAt') ??
    (legacy.updatedAt instanceof Date
      ? new Date(legacy.updatedAt.getTime() + OTP_EXPIRY_MS)
      : undefined);
  return {
    email: legacy.get('Email') || email,
    code: legacy.get('OTP'),
    expiresAt,
  };
}

function getUnlockedAttempts(challenge, now) {
  if (challenge?.lockedUntil > now) {
    const seconds = Math.ceil((challenge.lockedUntil - now) / 1000);
    throw new Parse.Error(
      429,
      `You have reached the maximum number of OTP verification attempts. Please try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`
    );
  }
  return challenge?.lockedUntil ? 0 : (challenge?.attempts ?? 0);
}

function getAttemptStateFields(challenge, email, attempts, lockedUntil) {
  const fields = { ...challenge, email: challenge?.email || email, attempts };
  delete fields.lockedUntil;
  if (lockedUntil) fields.lockedUntil = lockedUntil;
  return fields;
}

async function saveChallenge(collection, key, previous, fields) {
  // Serialize updates for one email across requests and server instances.
  const challenge = { ...fields, _id: key, revision: randomUUID() };
  if (previous?.revision) {
    const result = await collection.replaceOne(
      { _id: key, revision: previous.revision },
      challenge
    );
    return result.matchedCount === 1;
  }
  try {
    await collection.insertOne(challenge);
    return true;
  } catch (error) {
    if (error.code !== 11000) throw error;
    return false;
  }
}

export async function assertEmailOtpNotLocked(email) {
  const normalizedEmail = getOtpEmail(email);
  if (!normalizedEmail) return 0;
  const collection = getCollection();
  const challenge = await getChallenge(collection, normalizedEmail.toLowerCase(), normalizedEmail);
  return getUnlockedAttempts(challenge, Date.now());
}

export async function recordEmailOtpFailure(email) {
  const normalizedEmail = getOtpEmail(email);
  if (!normalizedEmail) return 0;
  const collection = getCollection();
  const key = normalizedEmail.toLowerCase();
  let challenge = await getChallenge(collection, key, normalizedEmail);

  for (;;) {
    const now = Date.now();
    const attempts = getUnlockedAttempts(challenge, now) + 1;
    const lockedUntil = attempts >= MAX_ATTEMPTS ? new Date(now + LOCKOUT_MS) : null;
    const fields = getAttemptStateFields(challenge, normalizedEmail, attempts, lockedUntil);
    if (await saveChallenge(collection, key, challenge, fields)) {
      if (lockedUntil) getUnlockedAttempts(fields, now);
      return attempts;
    }
    challenge = await getChallenge(collection, key, normalizedEmail);
  }
}

export async function resetEmailOtpFailures(email) {
  const normalizedEmail = getOtpEmail(email);
  if (!normalizedEmail) return;
  const collection = getCollection();
  const key = normalizedEmail.toLowerCase();
  let challenge = await getChallenge(collection, key, normalizedEmail);

  for (;;) {
    const now = Date.now();
    const attempts = getUnlockedAttempts(challenge, now);
    if (!challenge || (attempts === 0 && !challenge.lockedUntil)) return;

    const fields = getAttemptStateFields(challenge, normalizedEmail, 0);
    if (await saveChallenge(collection, key, challenge, fields)) return;
    challenge = await getChallenge(collection, key, normalizedEmail);
  }
}

export async function sendEmailOtp(email, deliver) {
  const normalizedEmail = normalizeEmail(email);
  const collection = getCollection();
  const key = normalizedEmail;
  let challenge = await getChallenge(collection, key, email);
  getUnlockedAttempts(challenge, Date.now());

  let code;
  do {
    code = randomInt(1000, 10000);
  } while (code === challenge?.code);

  await deliver(code);
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS);
  for (;;) {
    const attempts = getUnlockedAttempts(challenge, Date.now());
    if (
      await saveChallenge(collection, key, challenge, {
        email: normalizedEmail,
        code,
        expiresAt,
        attempts,
      })
    ) {
      return;
    }
    challenge = await getChallenge(collection, key, email);
  }
}

export async function checkEmailOtp(email, otp) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return 'missing';
  const collection = getCollection();
  const key = normalizedEmail;
  const otpText = String(otp ?? '');
  for (;;) {
    const challenge = await getChallenge(collection, key, email);
    const now = Date.now();
    const attempts = getUnlockedAttempts(challenge, now);
    if (!challenge) return 'missing';

    const matches =
      normalizeEmail(challenge.email) === normalizedEmail &&
      /^\d{4}$/.test(otpText) &&
      Number(otpText) === challenge.code;
    const expiresAt = challenge.expiresAt;
    const isExpired = !(expiresAt instanceof Date) || !(expiresAt.getTime() > now);
    if (matches && isExpired) {
      throw new Parse.Error(1010, 'OTP has expired. Please request a new OTP.');
    }

    if (matches) {
      // Single use: consume the challenge before reporting success. Delete
      // the stored challenge and any legacy OTP record for this email.
      if (challenge.revision) {
        const result = await collection.deleteOne({ _id: key, revision: challenge.revision });
        if (result.deletedCount !== 1) continue;
      }
      for (const candidate of new Set([email, normalizedEmail])) {
        if (!candidate) continue;
        const legacyQuery = new Parse.Query('defaultdata_Otp');
        legacyQuery.equalTo('Email', candidate);
        const legacyRecords = await legacyQuery.find({ useMasterKey: true });
        for (const record of legacyRecords) {
          await record.destroy({ useMasterKey: true });
        }
      }
      return 'valid';
    }

    const nextAttempts = attempts + 1;
    const lockedUntil = nextAttempts >= MAX_ATTEMPTS ? new Date(now + LOCKOUT_MS) : null;
    const fields = {
      email: normalizedEmail,
      code: challenge.code,
      expiresAt,
      attempts: nextAttempts,
      lockedUntil,
    };
    if (await saveChallenge(collection, key, challenge, fields)) {
      getUnlockedAttempts(fields, now);
      return 'invalid';
    }
  }
}
