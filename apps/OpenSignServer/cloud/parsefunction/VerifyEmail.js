import { checkEmailOtp } from './emailOtp.js';

export default async function VerifyEmail(request) {
  try {
    let user = request?.user;

    if (!user) {
      throw new Parse.Error(Parse.Error.INVALID_SESSION_TOKEN, 'User is not authenticated.');
    }

    let email = (request.params.email || user.get('email') || '').toLowerCase().trim();
    if (!email) {
      email = user.get('email');
    }

    // Verify the OTP for the requested address before applying any change.
    // checkEmailOtp enforces expiry, attempt lockout and single use.
    if ((await checkEmailOtp(email, request.params.otp)) !== 'valid') {
      throw new Parse.Error(400, 'OTP is invalid.');
    }

    const userQuery = new Parse.Query(Parse.User);
    const userObject = await userQuery.get(user.id, {
      sessionToken: user.getSessionToken(),
    });

    const currentEmail = (userObject?.get('email') || '').toLowerCase().trim();
    const changingEmail = Boolean(email) && email !== currentEmail;
    const isEmailVerified = user.get('emailVerified');

    if (isEmailVerified && !changingEmail) {
      return { message: 'Email is already verified.' };
    }

    if (changingEmail) {
      // Sync the extended user first: if it fails the account is left
      // untouched, instead of changing the login address with a stale profile.
      const extQuery = new Parse.Query('contracts_Users');
      extQuery.equalTo('UserId', {
        __type: 'Pointer',
        className: '_User',
        objectId: userObject.id,
      });
      const extUser = await extQuery.first({ useMasterKey: true });
      if (extUser) {
        extUser.set('Email', email);
        extUser.set('NormalizedEmail', email);
        await extUser.save(null, { useMasterKey: true });
      }
      // The account address is the login name, so it has to move with it.
      userObject.set('username', email);
      userObject.set('email', email);
      userObject.set('normalizedEmail', email);
    }

    userObject.set('emailVerified', true);
    const saved = await userObject.save(null, { useMasterKey: true });
    if (!saved) {
      throw new Parse.Error(400, 'Something went wrong, please try again later!');
    }

    return {
      message: changingEmail ? 'Email changed and verified.' : 'Email is verified.',
    };
  } catch (err) {
    console.log('err ', err.code + ' ' + err.message);
    throw err;
  }
}
