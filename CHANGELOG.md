## Release Notes

## 1.12.0 - December 1, 2026

### New

- Add a `hexeditor.defaultEditMode` setting to open files in insert or replace mode [#569](https://github.com/microsoft/vscode-hexeditor/issues/569)
- Add a setting to configure the default "Copy As..." format, thanks to [@Antecer via #540](https://github.com/microsoft/vscode-hexeditor/pull/540)
- Add select all bytes with Ctrl/Cmd+A [#552](https://github.com/microsoft/vscode-hexeditor/issues/552)
- Add cut (Ctrl/Cmd+X and the context menu) [#71](https://github.com/microsoft/vscode-hexeditor/issues/71)
- Add selecting whole rows by clicking or dragging in the offset gutter [#146](https://github.com/microsoft/vscode-hexeditor/issues/146)
- Add opening Go To Offset from the status bar; Go To Offset is now prefilled with the focused offset [#518](https://github.com/microsoft/vscode-hexeditor/issues/518)
- Add Cmd+Arrow navigation to the start/end of the row and file on macOS [#128](https://github.com/microsoft/vscode-hexeditor/issues/128)
- Add "Go To Next/Previous Non-Zero Byte" commands [#576](https://github.com/microsoft/vscode-hexeditor/issues/576)
- Add coloring bytes by their value with the `hexeditor.byteColors` setting, including just dimming zero bytes [#279](https://github.com/microsoft/vscode-hexeditor/issues/279) [#419](https://github.com/microsoft/vscode-hexeditor/issues/419), thanks to [@theNestruo via #603](https://github.com/microsoft/vscode-hexeditor/pull/603)
- Add showing control characters and spaces as symbols in the decoded text with the `hexeditor.renderControlCharacters` setting [#332](https://github.com/microsoft/vscode-hexeditor/issues/332), thanks to [@theNestruo via #603](https://github.com/microsoft/vscode-hexeditor/pull/603)
- Add choosing the encoding of the decoded text, such as UTF-8, UTF-16, Windows-1252, Shift_JIS or EBCDIC, with the `hexeditor.decodedTextEncoding` setting or the settings gear [#186](https://github.com/microsoft/vscode-hexeditor/issues/186) [#572](https://github.com/microsoft/vscode-hexeditor/issues/572)
- Add an EBCDIC row to the data inspector, thanks to [@rbanffy via #598](https://github.com/microsoft/vscode-hexeditor/pull/598)
- Tone down header colors and highlight the active row's offset [#132](https://github.com/microsoft/vscode-hexeditor/issues/132)
- Move "Hex Compare Selected" below "Compare Selected" in the explorer context menu, thanks to [@tomilho via #561](https://github.com/microsoft/vscode-hexeditor/pull/561)
- Restored unsaved changes now warn when the file changed since they were backed up
- Lower memory use when scrolling through large files: the editor no longer keeps every page it has displayed

### Fixes

- Fix file corruption when saving edits to files on non-`file` schemes, such as in vscode.dev [#585](https://github.com/microsoft/vscode-hexeditor/issues/585)
- Fix saves that change the file length replacing a neighboring `<name>.tmp` file, dropping file permissions, or replacing symlinks
- Fix overlapping saves leaving the editor in an inconsistent dirty state, and repeated replacements of the same byte sometimes saving an older value
- Fix deleting a selection made of several ranges removing the wrong bytes, and undoing such a delete (or a length-changing Replace All) after saving
- Fix edits made after reverting a previously saved file not appearing
- Fix Save As leaving the original editor pointing at the new file
- Fix "Compare Selected in HexEditor" opening a text diff in recent VS Code versions [#607](https://github.com/microsoft/vscode-hexeditor/issues/607)
- Fix "Overwrite" and "Revert" in the "file changed on disk" prompt acting on the active editor instead of the changed file
- Fix the editor not refreshing when the file name contains spaces or glob characters [#582](https://github.com/microsoft/vscode-hexeditor/issues/582)
- Fix the hex editor not closing when its file is deleted [#580](https://github.com/microsoft/vscode-hexeditor/issues/580)
- Fix files that can't be written, or are on read-only file systems, failing to open instead of opening read-only [#440](https://github.com/microsoft/vscode-hexeditor/issues/440)
- Fix delete and paste modifying read-only hex editors
- Fix inserting and deleting bytes in debug memory, where saving those changes always failed
- Fix 128K debug memory reads when inspecting bytes while debugging [#559](https://github.com/microsoft/vscode-hexeditor/issues/559)
- Fix the cursor resetting to the start of the file after switching focus [#575](https://github.com/microsoft/vscode-hexeditor/issues/575)
- Fix decoded text overlapping bytes after changing bytes per row [#578](https://github.com/microsoft/vscode-hexeditor/issues/578), and a stray append cell when decoded text is hidden
- Fix GUID values in the data inspector [#565](https://github.com/microsoft/vscode-hexeditor/issues/565), thanks in part to [@jogo- via #605](https://github.com/microsoft/vscode-hexeditor/pull/605)
- Fix Ctrl+F not working when Caps Lock is on, thanks to [@tomilho via #555](https://github.com/microsoft/vscode-hexeditor/pull/555)
- Fix regex Replace corrupting bytes next to matches that contain non-ASCII bytes, and case-insensitive search matching unrelated non-ASCII bytes
- Fix a failed search spinning forever, and the find widget searching in the background while closed
- Fix "Copy As > JSON" producing an object instead of an array of bytes
- Fix extra bytes appearing past the end of untitled documents and files on non-`file` file systems
- Fix the gear menu writing every hex editor setting to `settings.json` when one changed
- Fix the status bar showing hover or selection info from inactive hex editors, and a file handle staying open after closing an editor
- Fix "Open Active File in Hex Editor" failing when no editor is open
- Fix files that change on disk right after saving not being reloaded
- Fix the hover data inspector jumping over the bytes when the hovered byte scrolls out of view, and focus sometimes jumping back to the previously focused byte
- The read-only warning now hides after 3 seconds
- Localize more UI strings

### Engineering

- Move the webview to React 19, replace Recoil (no longer maintained) with Jotai, and replace react-popper with floating-ui
- Update dependencies, including TypeScript 7, ESLint 10, esbuild 0.28 and codicons 0.0.45
- Harden the webviews' content security nonce, resource roots and message validation
- Smaller extension package
- Test suite grows from 25 to 234 tests with coverage reporting, and CI runs on Linux, macOS and Windows with Node 24

## 1.11.1 - November 2, 2024

- Fix a display issue causing a blank editor [@Hexa3333 via #548](https://github.com/microsoft/vscode-hexeditor/pull/548)

## 1.11.0 - November 1, 2024

- Fix: ctrl+g scroll state being lost when restoring editor [#545](https://github.com/microsoft/vscode-hexeditor/pull/545)
- Fix: retain selection state when restoring webview [#544](https://github.com/microsoft/vscode-hexeditor/pull/544)
- Fix: not able to edit empty files [#543](https://github.com/microsoft/vscode-hexeditor/pull/543)
- Fix: correctly show big-endian utf-16 chars [#542](https://github.com/microsoft/vscode-hexeditor/pull/542)
- Add an experimental diff mode for the hex editor, thanks to [@tomilho via #522](https://github.com/microsoft/vscode-hexeditor/pull/522)
- Add a "Copy As..." action, thanks to [@lorsanta via #498](https://github.com/microsoft/vscode-hexeditor/pull/498)
- Add a UUID/GUID mode in the data inspector, thanks to [@jogo- via #500](https://github.com/microsoft/vscode-hexeditor/pull/500)

## 1.10.0 - April 22, 2024

- Fix bug in saving of restored editors, thanks to [@tomilho via #513](https://github.com/microsoft/vscode-hexeditor/pull/513)
- Add hovered byte status bar entry, thanks to [@tomilho via #502](https://github.com/microsoft/vscode-hexeditor/pull/502)
- Add insert mode, thanks to [@tomilho via #503](https://github.com/microsoft/vscode-hexeditor/pull/503)

## 1.9.14 - February 22, 2024
- Add ULEB128 and SLEB128 support in data inspector, thanks to [@jogo- via #488](https://github.com/microsoft/vscode-hexeditor/pull/488)
- Add display of status offset and selection count in hexadecimal, thanks to [@jogo- via #486](https://github.com/microsoft/vscode-hexeditor/pull/486)
- Add ASCII character in data inspector, thanks to [@jogo- via #483](https://github.com/microsoft/vscode-hexeditor/pull/483)
- Fix order of unsigned before signed int64 in data inspector, thanks to [@jogo- via #482](https://github.com/microsoft/vscode-hexeditor/pull/482)

## 1.9.13 - February 2, 2024
- Fix plugin description, thanks to [@deitry via #480](https://github.com/microsoft/vscode-hexeditor/pull/480)
- Fix listener leak when closing files
- Fix close hex editors when corresponding files are deleted
- Fix regex in binary files by using ascii for regex matches
- Fix re-run search if a file is reloaded from disk
- Add Localization to this extension using the Localization pipeline
- Fix slight selection bugs
- Fix improve range selection logic, support delete
- Add select between offsets feature, thanks to [@IngilizAdam via #470](https://github.com/microsoft/vscode-hexeditor/pull/470)
- Add common cjk encoding support in data inspector, thanks to [@liudonghua123 via #465](https://github.com/microsoft/vscode-hexeditor/pull/465)
- Fix dispose all disposables in openCustomDocument, thanks to [@lorsanta via #453](https://github.com/microsoft/vscode-hexeditor/pull/453)
- Add float16 and bfloat16 support in data inspector, thanks to [@lorsanta via #451](https://github.com/microsoft/vscode-hexeditor/pull/451)

## 1.9.12 - July 27, 2023
- Fix the selection count now updated when switching between tab groups, thanks to [@lorsanta via #449](https://github.com/microsoft/vscode-hexeditor/pull/449)
- Fix scrolling to the top when hit home key, thanks to [@lorsanta via #448](https://github.com/microsoft/vscode-hexeditor/pull/448)
- Fix editor failing to open read-only files, thanks to [@tomilho via #437](https://github.com/microsoft/vscode-hexeditor/pull/437)

## 1.9.11 - January 25, 2023
- Octal representation of the selected byte in the data inspector, thanks to [@brabli via #410](https://github.com/microsoft/vscode-hexeditor/pull/410)

## 1.9.10 - January 4, 2023
- Add a badge indicating offset and selection size, thanks to [@MoralCode via #401](https://github.com/microsoft/vscode-hexeditor/pull/401)
- Used a smaller page size when requesting debug memory
- Fixed many selection bugs
- Improved scroll/display performance
- Made a change to respect `editor.scrollBeyondLastLine`
- Aligned loading indicator style to match the rest of VS Code

## 1.9.9 - October 6, 2022
- Fixed a bug where the custom and native selection could be shown at the same time in the main hex view
- Binary type added to data inspector, thanks to [@jwr12135 via #370](https://github.com/microsoft/vscode-hexeditor/pull/370)

## 1.9.8 - July 28, 2022
- Fixed bug causing binary search to be incorrect, thanks to [@varblane via #367](https://github.com/microsoft/vscode-hexeditor/pull/367)
- Open active file in Hex Editor now works with non-text editors

## 1.9.7 - June 15, 2022
- Fixed bug causing bytes at page boundaries to be incorrect
- Fixed data overlapping in the data inspector

## 1.9.6 - April 21, 2022
- Fixed go to offset not working correctly
- Changed default decoding of decoded text to ASCII

## 1.9.5 - February 18, 2022
- Data inspector location is now configurable via the `hexeditor.inspectorType` setting.

## 1.9.4 - January 27, 2022
- Fixed bug with copy and paste not working

## 1.9.3 - January 13, 2022
- Files of any size can now be opened without issue (when operating locally)
- Find menu has been improved and aligns better with the VS Code UI
- Layout columns and decoded text views are now configurable
- Support viewing and editing memory of programs debugged in VS Code

## 1.8.2 - July 27, 2021
- Fix web compatibility due to incorrect bundle format

## 1.8.1 - July 26, 2021
- Even smaller bundle size
- Upgrade telemetry module for transparent telemetry logging in output channel

## 1.8.0 - July 22, 2021
- Fix bug preventing opening of large files
- Switch from webpack -> esbuild
- Reduce bundle size
- Fix file watcher on non-file path files

## 1.7.1 - June 18, 2021
- Fix bug preventing search from working

## 1.7.0 - June 4, 2021
- Support virtual workspaces
- Support untrusted workspaces
- Fixed invalid content security policy preventing codicon loading
- Updated to latest node modules

## 1.6.0 - April 28, 2021
- Improved find widget UI
- Fix scaling issues with larger font sizes
- Adoption of workspace trust API
- Fixed bug regarding place holder characters, thanks to [@whpac via #282](https://github.com/microsoft/vscode-hexeditor/pull/282)

## 1.5.0 - April 5, 2021
- Better trackpad scrolling
- New hex editor panel icon
- Tidying up of data inspector UI
- Additional setting to define default endianness, thanks to [@natecraddock via #215](https://github.com/microsoft/vscode-hexeditor/pull/215)

## 1.4.0 - February 4, 2021
- Move data inspector to its own hex panel
- Restyle search to look more like the normal VS Code widget
- Add preliminary support for untitled files
- Fixed a bug with selections not updating the data inspector

## 1.3.0 - September 8, 2020
- Allow extensions to configure the starting address for a file. See https://github.com/microsoft/vscode-hexeditor/pull/170 for details.

## 1.2.0 - July 23, 2020
- Simple File Watching implementation, editor will now respond to changes on disk outside of editor
- Support for copy and paste
- Support for Find with text regex, and hex wildcards (i.e FF ?? EE)
- Support for multi select, along with drag, drop, and keyboard selection improvements thank to [@jeanp413 via #92](https://github.com/microsoft/vscode-hexeditor/pull/92) for helping with that
- Fixed a bug with num pad not working inside the hex editor
- Fixed a bug with incorrect UTF-8 decoding inside the data inspector

## 1.1.0 - June 30, 2020
- Added simple editing support for hex and decoded text
- Fixed a bug preventing files over 18MB from being opened
- Added more keyboard navigation support via PgUp, PgDown, Ctrl + End/Home, and End/Home.
- Fixed a bug with empty files not rendering correctly
- Scroll position is now retained upon switching tabs

## 1.0.1 - June 11, 2020
- Add instructions to the README on how to use the extension
- Add an Open with HexEditor command

## 1.0.0 - June 8, 2020
- Hex Editor initial release
