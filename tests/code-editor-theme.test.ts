import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { defaultLightThemeOption, getDefaultExtensions } from "@uiw/react-codemirror";
import { describe, expect, it } from "vitest";
import { buildEditorTheme } from "@/components/editor/code-editor";

describe("CodeEditor theme synchronization", () => {
  it("sets EditorView.darkTheme to true in dark mode and omits defaultLightThemeOption", () => {
    const darkTheme = buildEditorTheme(true, false);
    const darkReadOnlyTheme = buildEditorTheme(true, true);

    expect(
      EditorState.create({ extensions: [darkTheme] }).facet(EditorView.darkTheme),
    ).toBe(true);
    expect(
      EditorState.create({ extensions: [darkReadOnlyTheme] }).facet(EditorView.darkTheme),
    ).toBe(true);

    const configuredExts = getDefaultExtensions({
      theme: darkTheme,
      basicSetup: { syntaxHighlighting: false },
    });
    expect(configuredExts).not.toContain(defaultLightThemeOption);

    const cmState = EditorState.create({ extensions: configuredExts });
    expect(cmState.facet(EditorView.darkTheme)).toBe(true);

    // Without explicit theme, react-codemirror prepends defaultLightThemeOption (#fff)
    expect(getDefaultExtensions({})).toContain(defaultLightThemeOption);
  });

  it("sets EditorView.darkTheme to false in light mode (editable and readOnly)", () => {
    const lightEditable = buildEditorTheme(false, false);
    const lightReadOnly = buildEditorTheme(false, true);

    expect(
      EditorState.create({ extensions: [lightEditable] }).facet(EditorView.darkTheme),
    ).toBe(false);
    expect(
      EditorState.create({ extensions: [lightReadOnly] }).facet(EditorView.darkTheme),
    ).toBe(false);
  });
});
