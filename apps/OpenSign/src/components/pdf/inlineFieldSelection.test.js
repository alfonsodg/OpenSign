// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render } from "@testing-library/react";
import {
  isEventInsideWidget,
  isInlineFieldTarget,
  shouldLinkSignerOnPlaceholderClick
} from "./inlineFieldSelection";

vi.mock("../../constant/Utils", () => ({
  cellsWidget: "cells",
  selectCheckbox: () => false,
  textInputWidget: "text input",
  textWidget: "text",
  changeDateToMomentFormat: () => "MM/dd/yyyy"
}));

import { renderField } from "./PlaceholderTypeFields";
import { renderText } from "./PlaceholderTypeText";
import { renderCheckbox } from "./PlaceholderTypeCheckbox";
import { renderDate } from "./PlaceholderTypeDate";

afterEach(cleanup);

const contextFor = (pos, overrides = {}) => ({
  props: {
    pos,
    data: { Id: "role-1", Role: "Obrero" },
    isPlaceholder: true,
    isNeedSign: false,
    isSignYourself: false,
    isSelfSign: false,
    xyPosition: [],
    index: 0,
    widgetPageNum: 1,
    uniqueId: "role-1",
    ...overrides.props
  },
  fontSize: 12,
  fontColor: "black",
  canEditInline: true,
  isReadOnly: false,
  iswidgetEnable: false,
  widgetValue: "",
  widgetData: "",
  textRef: { current: null },
  inlineError: false,
  textWidgetStyle: {},
  textWidgetCls: "w-full",
  formatWidgetName: () => "field",
  handleInlineTextChange: () => {},
  persistInlineValue: () => {},
  t: (key) => key,
  setwidgetValue: () => {},
  selectedCheckbox: [],
  setSelectedCheckbox: () => {},
  date: "",
  defaultData: "",
  response: "",
  selectWidgetCls: "w-full h-full",
  ...overrides
});

const clickCallsParent = (element, selector) => {
  const parentClick = vi.fn();
  const { container } = render(
    React.createElement("div", { onClick: parentClick }, element)
  );
  const target = container.querySelector(selector);
  expect(target, `rendered ${selector}`).toBeTruthy();
  fireEvent.click(target);
  return parentClick;
};

describe("inline field clicks reach the widget wrapper", () => {
  it("lets a text input click bubble so the widget gets selected", () => {
    const pos = { key: "w-text", type: "text input", options: {} };
    const parentClick = clickCallsParent(
      renderField("text input", contextFor(pos)),
      "textarea"
    );
    expect(parentClick).toHaveBeenCalledTimes(1);
  });

  it("lets a text-like field click bubble", () => {
    const pos = { key: "w-name", type: "name", options: {} };
    const parentClick = clickCallsParent(
      renderText("name", contextFor(pos)),
      "textarea"
    );
    expect(parentClick).toHaveBeenCalledTimes(1);
  });

  it("lets a checkbox click bubble", () => {
    const pos = {
      key: "w-check",
      type: "checkbox",
      options: { values: ["A"] }
    };
    const parentClick = clickCallsParent(
      renderCheckbox("checkbox", contextFor(pos)),
      "input[type='checkbox']"
    );
    expect(parentClick).toHaveBeenCalledTimes(1);
  });

  it("lets a dropdown click bubble", () => {
    const pos = {
      key: "w-dropdown",
      type: "dropdown",
      options: { values: ["A", "B"] }
    };
    const parentClick = clickCallsParent(
      renderField("dropdown", contextFor(pos)),
      "select"
    );
    expect(parentClick).toHaveBeenCalledTimes(1);
  });

  it("lets a date input click bubble", () => {
    const pos = {
      key: "w-date",
      type: "date",
      options: { validation: { format: "MM/dd/yyyy" } }
    };
    const parentClick = clickCallsParent(
      renderDate("date", contextFor(pos, { iswidgetEnable: true })),
      "input"
    );
    expect(parentClick).toHaveBeenCalledTimes(1);
  });
});

describe("inline selection click classification", () => {
  it("recognizes inline field controls and ignores other targets", () => {
    for (const tag of ["input", "textarea", "select", "option", "label"]) {
      expect(isInlineFieldTarget(document.createElement(tag)), tag).toBe(true);
    }
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    expect(isInlineFieldTarget(editable)).toBe(true);
    expect(isInlineFieldTarget(document.createElement("span"))).toBe(false);
    expect(isInlineFieldTarget(null)).toBe(false);
  });

  it("only opens the signer link modal from the selected widget surface", () => {
    const input = document.createElement("input");
    expect(
      shouldLinkSignerOnPlaceholderClick({
        currWidgetsDetailsKey: "w1",
        widgetKey: "w1",
        eventTarget: document.createElement("div")
      })
    ).toBe(true);
    expect(
      shouldLinkSignerOnPlaceholderClick({
        currWidgetsDetailsKey: "w1",
        widgetKey: "w1",
        eventTarget: input
      })
    ).toBe(false);
    expect(
      shouldLinkSignerOnPlaceholderClick({
        currWidgetsDetailsKey: "w1",
        widgetKey: "w1",
        eventTarget: document.createElement("label")
      })
    ).toBe(false);
    expect(
      shouldLinkSignerOnPlaceholderClick({
        currWidgetsDetailsKey: "w2",
        widgetKey: "w1",
        eventTarget: document.createElement("div")
      })
    ).toBe(false);
  });

  it("ignores synthetic clicks coming from DOM portals outside the widget", () => {
    const wrapper = document.createElement("div");
    const field = document.createElement("textarea");
    wrapper.appendChild(field);
    const portal = document.createElement("div");
    expect(isEventInsideWidget({ currentTarget: wrapper, target: field })).toBe(
      true
    );
    expect(
      isEventInsideWidget({ currentTarget: wrapper, target: portal })
    ).toBe(false);
    expect(isEventInsideWidget(undefined)).toBe(true);
  });

  it("wires the placeholder wrapper to receive field clicks and pass the event", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = fs.readFileSync(path.join(here, "Placeholder.jsx"), "utf8");
    expect(source).toContain(
      "onClick={(event) => handleOnClickPlaceholder(event)}"
    );
    expect(source).toContain(
      "onTouchEnd={(event) => handleOnClickPlaceholder(event)}"
    );
    expect(source).toContain("shouldLinkSignerOnPlaceholderClick({");
    expect(source).toContain("isEventInsideWidget(event)");
  });
});
