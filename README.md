A custom editor extension for Visual Studio Code which provides a hex editor for viewing and manipulating files in their raw hexadecimal representation.

## Features

- Opening files as hex
- A data inspector for viewing the hex values as various different data types
- Editing with undo, redo, copy, and paste support
- Find and replace

![User opens a text file named release.txt and switches to the hex editor via command palette. The user then navigates and edits the document](https://raw.githubusercontent.com/microsoft/vscode-hexeditor/main/hex-editor.gif)

## How to Use

There are three ways to open a file in the hex editor:

1. Right click a file -> Open With -> Hex Editor
2. Trigger the command palette (<kbd>F1</kbd>) -> Open File using Hex Editor
3. Trigger the command palette (<kbd>F1</kbd>) -> Reopen With -> Hex Editor

The hex editor can be set as the default editor for certain file types by using the `workbench.editorAssociations` setting. For example, this would associate all files with extensions `.hex` and `.ini` to use the hex editor by default:

```json
"workbench.editorAssociations": {
    "*.hex": "hexEditor.hexedit",
    "*.ini": "hexEditor.hexedit"
},
```

## Editing

By default, typing in the hex editor inserts new bytes before the focused byte. To overwrite bytes instead, press <kbd>Insert</kbd>, click the edit mode in the status bar, or run "Hex Editor: Switch Edit Mode". The mode new editors open in can be changed with the `hexeditor.defaultEditMode` setting.

## Configuring the Data Inspector

By default, the data inspector is shown just to the right of the data grid (or decoded text if enabled), but it can be configured (via the `hexeditor.inspectorType` setting) to instead show up while hovering over a data cell.

Another option is to give the data inspector a dedicated activity bar entry on the left (by setting `hexeditor.inspectorType` to `sidebar`) that appears when the hex editor is opened, causing the explorer or whatever sidebar you had opened to be hidden. If preferred, the hex editor view can be dragged into another view by dragging the ⬡ icon onto one of the other views. This can be used in combination with the `hexeditor.dataInspector.autoReveal` setting to avoid revealing the sidebar containing the data inspector altogether.

## Keyboard and Screen Reader Support

The hex editor can be used with only the keyboard and with screen readers.

| Key | Action |
| --- | --- |
| <kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd> | Move focus into the bytes, to the same byte in the decoded text, and out again. Focus comes back to the byte it left. |
| Arrow keys | Move between bytes. Hold <kbd>Alt</kbd> to move 8 times as far. |
| <kbd>Home</kbd> / <kbd>End</kbd> | Go to the start or end of the file. On macOS, <kbd>Cmd</kbd>+<kbd>Up</kbd> / <kbd>Cmd</kbd>+<kbd>Down</kbd> do too, and <kbd>Cmd</kbd>+<kbd>Left</kbd> / <kbd>Cmd</kbd>+<kbd>Right</kbd> go to the start or end of the row. |
| <kbd>Page Up</kbd> / <kbd>Page Down</kbd> | Move a page up or down. |
| <kbd>Shift</kbd> + any of the above | Select bytes. <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>A</kbd> selects all of them. |
| `0`-`9`, `A`-`F` | Edit the focused byte in the hex column, two digits per byte. In the decoded text, type characters instead. |
| <kbd>Insert</kbd> | Switch between inserting and replacing bytes. |
| <kbd>Delete</kbd> | Delete the selected bytes. |
| <kbd>Ctrl</kbd>+<kbd>G</kbd> | Go to an offset. |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>F</kbd> | Find. <kbd>Enter</kbd> and <kbd>Shift</kbd>+<kbd>Enter</kbd> go to the next and previous match, and <kbd>Alt</kbd>+<kbd>Enter</kbd> selects all of them. <kbd>Escape</kbd> closes the find widget and focuses the match you went to. |

The settings button is before the bytes in the tab order. It and the popup that asks how to paste text close with <kbd>Escape</kbd>, which puts focus back where it was.

Screen readers read the bytes as a grid, with the row and column of each byte in the whole file, even though only the rows on screen are rendered. Each byte is read with its value and offset, such as "4A, offset 0x1F". In the decoded text, control characters are read by their ASCII names, such as "NUL" or "LF". Screen readers also announce:

- the edit mode, when focus moves into the bytes and when it's switched,
- each byte you type, delete, cut, or paste, and undo and redo, and the first digit of a byte while it waits for the second,
- how many bytes are selected when you select with the keyboard,
- how many matches a search found, and which match you went to,
- when a file can't be edited because it's read-only.

These announcements are turned off when VS Code's `editor.accessibilitySupport` setting is `off`.

The data inspector that's shown beside the bytes is a region named "Data Inspector" before them. The inspector that shows while hovering over bytes can only be opened with the mouse, so with the keyboard or a screen reader, set `hexeditor.inspectorType` to `aside` or `sidebar`. The sidebar inspector is a view that can be focused with the "Focus on Data Inspector View" command.

## Known Issues

To track existing issues or report a new one, please visit the GitHub Issues page at https://github.com/microsoft/vscode-hexeditor/issues
