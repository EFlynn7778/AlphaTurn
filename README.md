<p align="center">
  <img src="src/assets/AlphaTurn.png" alt="AlphaTurn CNC Lathe CAM" width="600">
</p>

**Website:** [AlphaTurn](https://eflynn7778.github.io/AlphaTurn/)

**Download for Windows:** [Installer](https://github.com/EFlynn7778/AlphaTurn/releases/download/v1.0.5/AlphaTurn-Setup-1.0.5.exe) · [Portable version](https://github.com/EFlynn7778/AlphaTurn/releases/download/v1.0.5/AlphaTurn-Portable-1.0.5.exe)

AlphaTurn is a Windows desktop CAM workbench for **2-axis CNC lathes**, with automatic feature recognition and toolpath generation, simulation, 2D part drawing, postprocessor creation/editing, toolpath and collision verification with approval system for each operation, and much more. A focus on FANUC controls, with postprocessor flexibility to work with just about any lathe and gcode flavor. 

Suitable for beginners, or seasoned pros.

Sketch a part or import a model and AlphaTurn will automatically recognize features, select tooling, and generate toolpaths and G-code, ready to send to a machine with very little effort, or create them manually by yourself.

AlphaTurn has New Part Wizard that guides you through the entire process in just a few steps getting you from art, to part ready G-code in less than a minute for many part types.

Start with a part profile or a STEP, IGES or DXF, plan the cuts and tooling or let AlphaTurn do it for you, preview what the lathe will do, and generate G-code for your controller. 

You can also use it to inspect an existing NC program with the built-in backplotter without building a CAM project.

DNC capabilities allow you send NC files directly to a machine.

⚠️ THIS APP IS FULLY FUNCTIONAL, ALTHOUGH EXPERIMENTAL AT THIS TIME. REVEIEW THE G-CODE THOUGROUGHLY AND USE CAUTION WHEN RUNNING GENERATED G-CODE ON A REAL MACHINE ⚠️ 


**3D machining view** — Program Flow, toolpaths, workholding and the operation inspector in one workspace.

![AlphaTurn 3D machining view with the chuck, part, toolpaths and G-code](Reference%20Material/Screenshots/Main_3D.png)

<details>
<summary>More screenshots: 2D, split view, part drawing, tools and postprocessors</summary>

**2D cross-section** — Inspect the part profile, stock and tool motion alongside the posted program.

![AlphaTurn 2D cross-section with stock, part contours and toolpaths](Reference%20Material/Screenshots/Main_2D.png)

**Split 3D + 2D view** — Review both views of the same machining setup side by side.

![AlphaTurn split workspace showing 3D machining and the 2D cross-section](Reference%20Material/Screenshots/Main_Split.png)

**Part Drawing** — Sketch outside and inside profiles with dimensions and geometric constraints.

![AlphaTurn Part Drawing workspace with dimensioned outside and inside profiles](Reference%20Material/Screenshots/2D_Part_Drawing.png)

**Tool Library** — Manage holders, inserts, grades and turret stations.

![AlphaTurn Tool Library with the turret station map and holder and insert settings](Reference%20Material/Screenshots/Tool_Library.png)

**Postprocessor editor** — Configure controller-specific output while reviewing the compiled G-code.

![AlphaTurn postprocessor editor with controller settings and live compiled G-code](Reference%20Material/Screenshots/Postprocessor_Editor.png)

</details>


# AlphaTurn: What it is and why it's different

AlphaTurn is a Windows CAM program built only for 2-axis CNC lathes. It takes you from a part drawing or 3D model to checked G-code for your controller, then sends it to the machine.

General-purpose CAM packages handle mills, multi-axis machines and lathes, which makes them large and complex. AlphaTurn handles turning only, so the screens, terms and defaults are what a lathe programmer expects to see.

---

## 1. Getting the part in
- **Part Drawing:** sketch outside (OD) and inside (ID) profiles with dimensions and constraints such as tangent and perpendicular, add chamfers and radii, then edit them by dragging.
- **DXF import:** bring in a 2D profile, review and clean it up, then use it.
- **STEP / IGES import:** load a 3D model and AlphaTurn extracts the turned cross-section, with no manual redrawing.
- **Sample parts and templates:** start from a sample such as the stepped drive shaft, or a template like "Face + G71 rough + G70 finish".

## 2. New Part Wizard (art to G-code in about a minute)
- Start with **Material & Stock**, then open the blank **Part Drawing** step. Sketch or import a profile, add turned steps, or choose a starter print.
- It walks you through part, stock, material, workholding and tooling in a few steps.
- It finds the turned features, picks suitable tools and builds a complete operation list for you.
- Cutting speeds and feeds come from a library organized by material, insert grade and operation. You can override any value with your shop's own numbers.

## 3. Setup and workholding
- Define the stock size, material, work offset (e.g. G54) and units (inch or metric).
- Choose a chuck and jaw style, including stepped Kitagawa-style jaws, or draw custom jaws.
- **Tailstock support:** turn on live-center support, and AlphaTurn warns when a long, slim part should have it.
- **Second operation (Op 20):** flip the part into soft jaws. Select a highlighted cylindrical OD land on the simulated flipped blank; the conceptual jaws grip that land and clear the other enclosed OD features. Internal and tapered grips are not supported by this selector. Op 10's finished shape carries over as the new starting stock, and its OD/ID drawing is mirrored end-for-end. The new rear setup starts with only a facing operation; add any rear OD/ID operations yourself. **Rear setup…** lets you select a grip again and refresh the rear stock and jaws without changing the rear drawing or operations. Updating the rear drawing is a separate action with a preview; applying it replaces the rear geometry but keeps the operations and chain selections. Simulated stock and jaw clearances are approximate: independently verify the actual workpiece, insertion, seating, grip length, jaw dimensions, clamping force, tool clearances, rear datum and all operations before machining.
- **Shop machine profiles:** open **Shop settings → Shop machines** to save the current postprocessor, turret tools, spindle limits and optional serial DNC connection. Select a saved profile in the New Part Wizard under **Material & Stock**. The wizard copies the settings into the new project, so later changes to the saved profile don't affect existing jobs.
- **Soft-jaw boring:** generates the G-code to bore soft jaws to fit the part.

## 4. Operations (Program Flow)
All operations live in one reorderable list. Each has its own inspector panel and F1 help.

| Category | Operations |
|---|---|
| Facing & turning | Facing, straight turning, OD contour roughing (G71), X-direction roughing (G72), OD finishing (G70) |
| Boring | ID contour roughing and finishing |
| Grooving | OD, ID and face (axial) grooving |
| Threading | External and internal threading (G76 / G92) |
| Holemaking | Center drilling, drilling (plain, dwell, peck, chip-break), rigid tapping (G84) |
| Part-off | Parting with the spindle switching from constant surface speed (CSS) to fixed RPM near the center |
| Manual | Custom paths (hand-written G moves) and machine functions (stops and notes) |

Tool-control options include tool nose radius compensation (G41/G42), tangent or 45° lead-ins and lead-outs, peck depths, stock allowances, and CSS with an RPM limit.

## 5. Tooling
- **Tool Library:** set up holders, inserts, grades and nose radii with a visual turret station map. Hover over or keyboard-focus a tool in the list to preview its geometry.
- **Tool catalog:** pick holders and inserts by their ISO code, with a diagram of each.
- **Holder editor:** edit holder shapes so collision checks use the real geometry.
- Import, export and share tool libraries, and export a tool list as CSV.

## 6. Seeing what the machine will do
- 3D machining view, 2D cross-section, or both side by side.
- The 3D **Layers → Realistic Surface View** option softens stock and hardware outlines without hiding toolpaths, cutaways or collision warnings. The Layers menu reports the WebGL renderer when available. Hardware acceleration is requested automatically; browser, driver and operating-system settings determine whether it is available, with a reduced-cost software fallback.
- A material-removal simulation with play, pause and step controls and a timeline that marks collision points.
- Completed part-off cuts remove the separated piece from subsequent stock and collision checks. In a rear setup, **Layers → Hide Part-Off Slug** hides the separated waste in both viewports; **Part-Off Slug Drop** instead displays it in the catcher. First-side finished parts remain visible and are available when creating rear stock. The translucent raw-stock envelope still shows the original blank as a reference, not material used for collision checks.
- Separation is modeled only after the cut reaches the modeled center or bore. Imported NC requires a recognized external grooving tool and a straight radial plunge; other NC cutoff methods are not automatically identified. The model assumes the detached piece has cleared the machine and does not check its fall or catcher clearance. Independently verify the real setup and program before machining.
- The tool nose and its compensation point are drawn in 2D, so you can see exactly where the programmed point sits.
- The G-code panel stays linked to the toolpath: click a line to see that move.
- Hover over a cycle such as G71 or G76 to see what it does.

## 7. Checking and approval (a key difference)
- **Findings:** automatic checks flag collisions, gouges, turret-station conflicts, risky RPM and slenderness problems.
- **Approval:** review each finding, then approve it or fix it. Approved findings are hidden but stay reviewable and restorable. You can't miss an unreviewed warning.
- **Diff:** compare the G-code before and after a change, line by line.
- **Cycle time:** estimated run time that calibrates itself. Enter the actual time from the machine, and AlphaTurn learns a correction factor for each post.

## 8. Post processing and output
- Editable postprocessors: FANUC 0T and 0i, Haas NGC, LinuxCNC and generic G-code. Clone one and adapt it to almost any lathe or G-code style.
- The post editor shows the finished G-code live as you change settings.
- Export the NC file, or send it directly to the machine over serial DNC, with saved machine profiles and XON/XOFF or RTS/CTS flow control.
- Setup sheets for the operator, which you can print or export as PDF or HTML.

## 9. Existing programs
- **Backplot NC:** open any G-code file, even one AlphaTurn didn't create, and see its toolpath without building a project.
- **Edit G-code:** select **Edit G-code** beside **Copy NC**, then apply the edits to backplot them. While backplot is active, copy, download, and DNC use the active NC buffer; select **Return to CAM** to return to generated operations. Edits live only in the session and do not change operations or saved projects, so download or copy the NC to retain them.
- The NC editor shares syntax colors and code hover help with the main display, including compact code and inline comments. It has line numbers, active-line highlighting, undo/redo, and **Find / Replace** (Ctrl+F). Type a G/M code or press Ctrl+Space for completion, then Tab/Enter to accept. Tooltips describe common meanings for the selected controller dialect, with an explicit manual-check reminder for unknown codes; they do not imply simulation support.
- **Cycle assistant:** put the cursor on a canned-cycle block to edit its existing numeric parameters using contextual explanations. Adjacent cycle blocks are shown for two-block formats, and FANUC G76's packed P word can be edited as finish passes, chamfer, and tool-tip angle. **Update cycle block** changes the editor draft only; **Apply and Simulate** applies the program. Values retain the NC program's units, integer scaling, and formatting conventions; contour references are not automatically renumbered.
- NC backplotting is an approximation, not a controller emulator. Cycles, offsets, cutter compensation, macros, and other controller-specific behavior may differ. Detected unsupported or approximated features block applying edits and DNC from the active buffer; detection is not exhaustive. Review and verify every program independently before machining.

## 10. Everyday workflow
- Projects are saved as single `.atp` files, with autosave and crash recovery.
- Unlimited undo and redo, plus a history list that describes each change in plain words.
- Built-in help, F1 help for the selected operation, a keyboard-shortcut reference and a Start Page.
- Light and dark themes.
- Auto-update support, so fixes arrive without reinstalling once releases are publicly hosted.

---

## How it differs from other lathe CAM programs

| | Typical general-purpose CAM | AlphaTurn |
|---|---|---|
| **Focus** | Milling, multi-axis and turning in one large package | Turning only, with lathe-specific screens and terms |
| **Learning curve** | Weeks; lots of setup before the first part | A guided wizard gets beginners to posted code fast |
| **Program output** | Often long point-to-point moves | Uses the controller's own canned cycles (G71/G70/G72/G76/G84), so programs are shorter and easier to edit at the machine |
| **Checking** | Simulation, with warnings that are easy to ignore | Findings you must approve, collision timeline, G-code diff |
| **Second setup** | Usually manual | Built-in flip into soft jaws, plus a soft-jaw boring program |
| **Shop knowledge** | Generic feed and speed tables | Your own cutting-data overrides, plus cycle times calibrated against the real machine |
| **Old programs** | Usually needs a separate backplot tool | Backplotter built in |
| **Getting code to the machine** | Often a separate DNC program | Serial DNC built in |

## Current limits:
- 2-axis turning only: no live tooling, C or Y axis, sub-spindle or mill-turn. (those features to come)
- Windows only.
- Experimental: always review the G-code and prove out programs carefully on the machine.
- The installers aren't code-signed yet, so Windows shows a SmartScreen warning on first run.

## Feature Set
- Windows desktop CAM for 2-axis CNC lathes, designed for beginners and experienced machinists.
- Start from a hand-drawn profile, DXF, STEP or IGES model.
- Sketch and edit dimensioned OD and ID profiles with geometric constraints.
- Automatically recognize turning features and build a starting toolpath and operation list.
- New Part Wizard guides setup, tooling and program creation.
- Program Flow lets you add, configure and reorder machining operations.
- Supports facing, OD and ID roughing/finishing, drilling, tapping, grooving, threading and parting.
- Generates controller canned-cycle code, including common FANUC turning cycles.
- Includes editable postprocessors for FANUC, Haas NGC, LinuxCNC and generic G-code.
- Preview posted G-code as you edit a postprocessor.
- Manage tools, holders, inserts, grades, nose radii and turret stations.
- Import and export tool libraries; export tool lists to CSV.
- Use material- and insert-grade-based feeds and speeds, with shop-specific overrides.
- Define stock, material, work offsets, chuck, jaws and tailstock support.
- Plan a second, flipped setup using soft jaws, and generate soft-jaw boring code.
- View toolpaths in 3D, 2D cross-section or split view.
- Simulate material removal and step through the tool motion.
- Review collision and other findings, including turret conflicts and setup-related warnings.
- Approve reviewed findings while keeping them available to revisit.
- Compare G-code changes with a line-by-line diff.
- Estimate cycle time and calibrate estimates using actual machine times per postprocessor.
- Backplot existing NC programs without creating a CAM project.
- Send or drip-feed NC files over serial DNC with saved machine profiles and flow control.
- Create printable setup sheets or export them as PDF or HTML.
- Save projects as `.atp` files with autosave, crash recovery, undo, redo and change history.
- Includes sample projects, built-in help and operation-specific F1 help.
- Focuses exclusively on 2-axis turning, rather than combining lathe workflows with milling and multi-axis features.
- Brings CAM, G-code review, backplotting and serial DNC together in one application.
- **Currently experimental:** review and prove out all generated G-code before running it on a machine.


## What you can do

- **Define the part and setup.** Sketch and dimension outside and inside profiles in **Part Drawing**, import a DXF profile, or extract a turning section from a STEP or IGES model. Set the stock, material, chuck and jaws, and plan a second setup for a flipped part.
- **Build a turning program.** In **Program Flow**, add and reorder operations such as facing, roughing, finishing, drilling, boring, grooving, threading, rigid tapping and cutoff. Use the **Tool Library** to manage holders, inserts and turret stations. Work in metric or inch units.
- **Preview the cuts.** Follow tool motion and stock removal in a 3D view or a 2D cross-section. Check estimated cycle time, review flagged issues in **Findings**, compare G-code changes with **Diff**, or load an existing NC program into **Backplot NC**.
- **Prepare the job for the shop.** Choose an editable postprocessor; built-in options include FANUC 0T and 0i, Haas NGC, LinuxCNC and generic G-code. Export the NC file or send it from the desktop app over serial DNC. Print a setup sheet or export it as PDF or HTML, and export the tool list as CSV.

## Try a sample part

Open the stepped drive shaft sample from the **Start Page**, select an operation in **Program Flow**, and click **Simulate** to see how the toolpath and G-code line up. When you're ready to start your own part, the **New Part Wizard** builds a starting program from your part and setup choices. Save the editable project as an `.atp` file. Press **F1** with an operation selected to open help for that operation.

Simulation and findings help you review a program, but they can't prove it's safe to run. Verify the controller settings, tooling, workholding and clearances independently, and prove out the posted program before cutting.

### Drawing and editing profiles

- **Profile table (OD/ID)** edits an ordered turning profile with diameters, absolute Z or signed axial steps, arcs, radii and chamfers. Review the preview before applying; the other profile and independent construction geometry are retained. Table replacement rebuilds the edited profile's dimensions/relations; Undo restores the previous sketch.
- The exact-input bar supports **Absolute / Relative** coordinates and independent diameter/Z entry. A blank axis stays at the selected point or current drawing endpoint; relative diameter values are diameter changes, not radius changes. For Line/Centreline/Circle, pick the first point and enter length/angle or radius. **Tab** focuses exact input. Invalid entries are reported without changing the drawing.
- Use **Selection filter** for points, edges or dimensions. **Alt-click** cycles nearby overlapping points/edges; **Select connected** expands a contour selection.
- **Move / Duplicate / Copy / Paste** provide a solved preview, diameter/axial offsets and an origin or first-selected-point anchor. Rotation is limited to construction geometry and jaw sketches. Conflicting driving relations must be edited or removed before applying an exact transform. Copies retain internal relations but not fixed locks or origin/axis dimensions that would pull them back onto the original.
- Newly applied sketch fillets/chamfers have **Edit corner size** and **Restore sharp corner** actions. If adjacent geometry has since changed, restoration is refused rather than overwriting later edits.
- Double-click a dimension to preview a new value. **Cancel** leaves the drawing unchanged; conflicting driving relations are reported. The definition indicator is a constraint-count estimate, not a guarantee of complete geometric constraint.
- **Snap options** independently control endpoints, midpoints, centres, quadrants, intersections and alignment. The nearest eligible target wins, including line/arc and arc/arc intersections. Inch-mode grid steps are exact inch values.
- **Check** previews same-role free endpoint repairs using an explicit tolerance (default 0.01 mm); a second confirmation performs the merge. Small segments are not automatically treated as gaps or deleted.
- If an OD/ID contour becomes invalid, a visible warning explains that CAM retains that side's last valid contour until the drawing is repaired.

### Automatic updates

Installed copies check for updates 10 seconds after launch and offer to download a newer release. They show download progress on the taskbar button and install it on restart, or the next time AlphaTurn closes. Users can choose **Help → Check for Updates…**, turn off **Help → Check for Updates Automatically**, or skip a specific version. The portable executable does not update itself; its update check links to the releases page instead.

Updates are read from GitHub Releases, so the repository (or a separate public releases repository set in `build.publish`) must be public for clients to download them. To serve updates from inside the shop network, copy `latest.yml`, the setup `.exe` and its `.blockmap` to a folder published over HTTP(S), such as IIS or a NAS web share. Then point each PC at it with `"feedUrl": "http://server/alphaturn/"` in `%APPDATA%\AlphaTurn\update-settings.json`, or with the `ALPHATURN_UPDATE_URL` environment variable.

## Project files

AlphaTurn projects are saved as **`.atp`** files (AlphaTurn Project — a versioned JSON document). The installer registers the `.atp` extension, so double-clicking a project opens it in AlphaTurn; if AlphaTurn is already running, the file opens in the existing window.

- **File → New / Open… / Save / Save As…** (`Ctrl+N`, `Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+S`). The window title shows the current file name, with a `•` when there are unsaved changes.
- **File → Open Recent** lists recently used projects.
- Closing the window, opening another project or starting a new one with unsaved changes asks whether to save them first.
- Legacy `.alphaturn.json` / `.json` project exports still open. Files saved by a newer version of AlphaTurn are refused rather than partially loaded.
- Full editable sketches, including construction geometry, relations and dimension placement, are stored per setup in project files, library saves and recovery data. Older projects without a sketch rebuild one from their profiles.
- In the browser build, **Save** stores the project in the in-app project library and project files are downloaded instead.

The **Projects** manager keeps the in-app project library. Its **Backups** tab provides manual backup and restore; AlphaTurn snapshots changed projects at most once per minute and retains the latest 20.

### Where data is stored

The desktop app keeps settings, tool and post libraries, the project library and the working draft as files in its user-data folder (`%APPDATA%\AlphaTurn` on Windows) instead of browser storage, so clearing caches does not lose them. Data from earlier versions is migrated automatically on first launch. **Help → About AlphaTurn → Open data folder** opens the folder; back it up to keep your libraries. Window size and position are restored between sessions.

## Start page and help

AlphaTurn opens on a **Start Page** with recent projects, sample parts, the New Part Wizard and a link to Help. Untick **Show at startup** to skip it; reopen it with **File → Start Page** or the home button in the header.

Press **F1** (or the **?** button) for searchable help. With a block selected, F1 opens that block's topic. The Help panel includes these README sections, so it stays current.

## Undo, redo and history

**Ctrl+Z** / **Ctrl+Y** undo and redo edits to operations, tools, stock/setup and drawing profiles. The history button next to undo/redo in the Program Flow header lists recent edits; click an entry to jump back to it. On the Contours tab, Ctrl+Z uses the sketch editor's own undo stack. Post settings are not part of the history.

In the Program Flow list, use the arrow keys, Home and End to select a block, and **Alt+↑/↓** to move it. **Space** enables or disables the block, **Del** removes it (Ctrl+Z restores it), and **Enter**/**F2** renames it.

## Units

With the post set to **INCH**, lengths, feeds and cutting speeds are shown and entered in inches (in/rev, SFM) throughout the app, including dialogs, the sketch editor, the setup sheet and the 3D/2D views. Projects always store millimetres internally, so switching units never changes the part. Catalog tool names keep their metric ISO designations.

## Tool library sharing

The Tool Library **Library ▾** menu imports and exports the library as JSON (complete, lossless) or CSV (for spreadsheets; values are in mm). An import can merge into the library (matching tools are updated by id, new tools are added) or replace it.

To share one library across workstations, **Link shared library…** points AlphaTurn at a JSON file on a network drive (or creates one). **Load from shared** pulls the shared tools and **Publish to shared** writes your library back. Publishing is refused if someone else changed the file since you last loaded it; load first, then publish again.

## Program output

Each program starts with an information block after the program number: part number, revision, material, programmer, date and post / AlphaTurn version. Fill in **Part No.**, **Rev** and **Programmer** in the Setup inspector. Turn the block off with **Program Info Header** in the post settings.

The **Diff** button in the G-code dock shows what changed since the previous regeneration (the date line is ignored). Pin a baseline to compare against a fixed version, such as the program that is already proven out on the machine.

The Setup Sheet can be **printed** directly. It can also export the turret **tool list as CSV** with stations, tools, the operations using them and cut time, or be saved as PDF or HTML.

## Feeds and speeds library

Open **Shop settings** (the settings button in the header) → **Feeds & speeds library**, or **Edit library** in an operation's Feeds inspector. Select the material, insert grade and operation, enter cutting speed, feed and fixed spindle RPM, and **Save shop override**. Use `*` for a material-wide rule covering all grades; an exact grade takes precedence. Grade matching ignores case and surrounding spaces. Values display in the current units and are stored in metric units.

The wizard, new projects, flipped setups and newly added blocks use this shared library. Changing the library, material or tool does not overwrite an existing operation: select **Apply library values** in its Feeds inspector to update it explicitly (and undo with Ctrl+Z). Threading and tapping retain their synchronized pitch rather than adopting a turning feed. Cutting speed applies to CSS/G96 operations; fixed RPM applies to RPM/G97 operations, subject to the configured machine limits.

Without a shop override, the library supplies material-based starting points. These are not manufacturer-verified recommendations for a particular insert grade. Verify actual tooling, rigidity, coolant and manufacturer cutting data, and prove out the program before machining. Overrides are saved on the workstation independently of `.atp` projects and undo history.

## Cycle-time calibration

Select **Calibrate cycle time** below the Program Flow summary, or **Shop settings → Cycle-time calibration**. With a complete, non-empty CAM program selected (not external backplot or **Up to selected**), enter the actual machine cycle time in **seconds** and select **Record run**. Measure the same start and end as the program estimate.

AlphaTurn learns a correction factor for the active post: **sum of actual seconds ÷ sum of raw estimated seconds** across recorded runs. Each run is compared with the uncalibrated estimate, so repeated calibration never compounds an already corrected estimate. The factor is applied to the Program Flow total and operation times, and to setup-sheet, traveler and tool-list time estimates. The simulator's timeline, feeds and posted G-code are unchanged.

Calibration persists on this workstation across projects using the same post. Use a separate post for machines needing different factors; **Reset this post** clears its recorded runs and restores a factor of 1. A correction factor improves estimating but cannot model every tool change, operator pause or machine behavior.

## Accessibility

The header theme button cycles **dark → light → high contrast**, and **View → High Contrast Theme** selects high contrast directly. Dark mode uses lighter secondary text for readable labels and hints on gray panels. All controls show a visible focus ring for keyboard navigation.

## Importing STEP and IGES

Use **CAD In** in the contour editor (also available in the guided part wizard) to open `.step`, `.stp`, `.iges`, or `.igs` files. Choose a body, the CAD turning axis, its center, the section half, and the front direction. The preview places the selected front end at Z0 and shows the extracted OD and, when detected, ID. CAD units are converted to millimeters; check the displayed dimensions and preview before importing.

The importer sections a triangulated model, not the original exact curves. It requests a 0.01 mm meshing deflection, which is not an accuracy guarantee. It cannot verify that a model is solid or rotationally symmetric; off-axis features and other sections are not represented. Complex sections with multiple radial regions or disconnected bores may be rejected. Check the original model and all imported contours, dimensions, units, and toolpaths independently before machining.

CAD import uses [occt-import-js](https://github.com/kovacsv/occt-import-js) and Open Cascade. Their license texts are available from the import dialog; review their distribution requirements when packaging the application.

## Wizard tool recommendations

For bored holes, the wizard selects a drill already in the turret that fits the smallest modeled ID, leaves at least 0.5 mm on diameter for boring, and has sufficient modeled reach. If none fits, it offers a catalog suggestion for review rather than assuming it is installed. The boring bar must fit the actual pilot. Blind holes, drill points, bar projection, and holder and insert envelopes still require independent verification.

The wizard detects OD back-turning flanks that the selected turning tool cannot reach. It keeps ordinary OD roughing and adds a **G72 X-Direction Roughing** block between OD roughing and OD finishing, using the selected OD grooving tool, to clear what the turning tool leaves there. If no grooving tool is installed it offers a catalog suggestion for review. Finishing the flank still needs a suitable +Z tool and chain, which the wizard suggests but does not generate. Verify the approach, blade reach, holder clearance, stock and posted path before machining.

## X-direction OD roughing (G72)

**Add block ▾ → OD Turning → G72 X-Direction Roughing (OD)** (also listed under Grooving & Parting) roughs the OD with passes that cut toward the centerline in X and step along Z. The block is placed after OD roughing and before OD finishing. Its settings are in the block inspector:

- **Tool**: an OD grooving tool plunges; an OD turning tool roughs in the facing direction. A turning insert cuts toward one side only, so it stops where the contour drops behind a shoulder and needs an open side to start from.
- **Cut Region**: *Automatic* cuts only where the OD turning tool of the program cannot reach (back-turning flanks and the stock left behind them). *Whole contour* cuts the OD contour, a selected sketch chain, or an optional Z range. A new block starts in Automatic when the part has such a region, and in Whole contour otherwise.
- **Z Step / Pass** (the G72 `W` word), **OD** and **Wall Allowance**, **Clearance**, and for grooving tools a **Peck Depth** for expanded plunges.
- **Z Traverse Direction**: *Automatic* preserves contour/tool-based stepping; *Negative Z* steps toward the chuck and *Positive Z* toward the tailstock. The direction applies to G72 and expanded plunges. G72 eligibility and clearance checks still apply; a contour that deepens in the chosen direction uses expanded plunges instead. A turning tool must be oriented for the selected direction.
- **Cycle**: *G72 when eligible*, *G72, report if not possible*, or *Expanded X plunges*.

The contour is split where its radius changes between rising and falling, and a grooving tool starts each piece at its deep end, so one block can rough both sides of a neck. Stock already removed by earlier blocks is skipped: a block placed after an OD roughing block that cleared the same area cuts nothing and says so in Findings. The badge at the top of the inspector shows what the block currently posts.

G72 is posted by the FANUC 0T and 0i posts with canned cycles enabled, for a piece whose contour only rises in the stepping direction. It is a two-block Type I cycle with the real contour between `P` and `Q`; the stepping direction follows from the cycle start and the Z-only first contour block, so it steps toward the tailstock when the deep end is at the chuck side. A first plunge into solid stock is posted as an explicit `G01` before the cycle. Pieces that do not qualify, other posts and any peck depth post as expanded `G01` plunges. G72 feeds each pass to depth in one move and ends with a pass along the contour, which side-loads a grooving insert on steep contours; use expanded plunges if the insert is not suited to that.

Every plunge depth is the highest contour point under the whole insert width plus the allowance. Holder clearance is not checked against the drawn holder outline: a plunge is skipped and reported only when it is deeper than the holder's **Neck / Blade Reach** (Edit Holder; by default the holder's catalog cutting depth: 20 mm for CoroCut 1-2 `…123G20`/`…123F20`, 18 mm for MGEH 2525-3, about 0.72 × shank for other blades), less a 1 mm margin, beside taller stock on the side where the shank overhangs. Set the reach to the actual blade depth, and verify holder, insert and machine clearance independently.

The wizard requires review of blocking drill-fit, boring-bar clearance and oversized stock-bore findings. Fix each finding or explicitly approve it to build the plan; approvals are cleared if the plan changes or the wizard is reopened. A missing or invalid required drill or boring bar must be selected rather than approved. Approval does not remove CAM collision checks or establish that a toolpath is safe; independently verify the setup and generated program before machining.

## Serial DNC

In the G-Code dock, choose **DNC** to add machine profiles for the current project. Profiles include the serial port, baud rate, data bits, parity, stop bits, XON/XOFF or RTS/CTS flow control, DTR/RTS, line endings, stream or line-by-line transfer, and optional character/line pacing. Profiles are included in saved projects, project exports, and recovery backups.

To send an old program or one created outside AlphaTurn, select **File from disk** under **Program source**, then **Choose NC file...**. Any file extension is supported for text NC programs up to 50 MB. The window shows the filename, line count and a preview before you send. This does not replace or modify your AlphaTurn project. External programs are not checked by AlphaTurn CAM, so review them independently before sending. The selected machine's line endings, flow control and pacing apply to both sources.

Serial port scanning and transfer are available in the Electron desktop app. Confirm the settings and cable/adapter for the target controller before sending; DNC handshaking and line-ending requirements vary by machine. The sender supports serial flow control and pacing, but does not implement controller-specific per-line ACK protocols.

## Tool geometry limitations

### B208 workholding

The existing B208 selection now represents the standard **recess-mount B-208**, not the B208A6: fixed 210 mm body diameter, 91 mm body length and 52 mm through-bore. These dimensions are shared by the plots and clearance checks; the body no longer grows to fit stock or overhanging jaws. Existing projects retain their jaw selection.

Select **Kitagawa HB08A1 Hard Jaws** or **Kitagawa SB08B1 Soft Jaws** in Setup (also available in the guided setup wizard). Both are 35 mm wide. The hard-jaw envelope is 86 mm radial length by 51 mm axial height, with 31/18 mm radial step lengths and 12 mm axial step rises. The soft blank is 95 mm radial length by 38 mm axial height and uses the configured bored-pocket depth. A 1 mm mounted offset gives front projections of 52/39 mm. Hard-jaw selection initially uses the inner land; outer lands require a sufficiently large grip diameter. Unsupported inside gripping, impossible jaw positioning, excessive soft-pocket depth and through-stock exceeding the chuck bore are errors.

The named Kitagawa jaws have circular gripping lands across their width, centred on the spindle. The selected land's bore diameter follows the held stock OD in Setup automatically; other hard-jaw steps retain their radial offsets. The 2D axial centre section still shows straight lands, as a section through a cylindrical bore should. The CAM and backplot clearance envelope includes the jaw's tangential width. Curved mesh surfaces use a 0.002 mm chord tolerance; this is a rendering tolerance, not a guarantee of machining or collision accuracy.

The 3D part's cutaway walls use two matte, theme-aware neutral shades to keep coloured toolpaths legible. A rendering-only depth bias on the walls prevents coplanar paths from being hidden; geometry and collision checks are unchanged.

The 3D body has an open bore, edge chamfers, master-way/key details and face sockets on the drawing's 133.4 mm bolt circle; named jaws show their mounting sockets. Use **Fit Chuck** in the 3D camera toolbar to frame the complete assembly. These are procedural external-envelope models, not complete manufacturer CAD assemblies: mounting adapters, internal wedges, serration teeth and hardware clearances remain approximate or unmodeled. The circular hard-jaw representation does not establish that a supplied HB08A1 set has been machined to that bore. Confirm the actual jaw indexing, bored profile, adapter and machine setup independently.

Dimension sources: Kitagawa [B208 product specifications](https://kitagawa.global/en/products/power-chucks/open-centre/kitagawa-b208-open-centre-power-chuck-1), [standard B208 drawing 61P214654](https://prod.kiw.co.jp/mtools/inc/data/PDF/DHP-61P214654.pdf), [HB08A1 jaw dimensions](https://prod.kiw.co.jp/mtools/inc/data/IMG/HB_B-208_HOH-208.jpg), and [standard soft-jaw dimensions](https://prod.kiw.co.jp/mtools/inc/data/IMG/SJ_B-208_BB208_BS308_HOH-208_ML08.jpg). The manufacturer's standard soft-jaw table labels the blank SJ08B1; the regional product listing calls the matching jaw SB08B1.

### Critical findings only

CAM and imported-NC findings retain errors (including detected collisions, invalid tooling and incomplete/invalid programs) and critical cautions for tailstock interference, incompatible cutting direction, wrong-side compensation, center-drill body overtravel and a disabled custom post hook. Routine tooling-fit advice, estimated spindle overload, tight-clearance margins, residual-stock advice and expanded-cycle/preview notices are hidden. Collision checks, load calculations and toolpath generation are unchanged. An empty findings list does not establish machine safety; verify controller options, tooling and the complete setup independently.

Tool and insert previews are schematic, not manufacturer-specific models. Default holder proportions follow catalog values: external holders sit at the ISO 5608 functional width (WF 32 mm for 25 mm 95° holders) with catalog head lengths, grooving and parting blades are one piece with a clamp jaw and stay insert-thin down to their rated cutting depth, boring bars use ISO 6261 tip offsets (f1), and drills show a standard ER collet nut or an ISO 9766 flanged U-drill shank. Laydown threading inserts (08, 11, 16 and 22 size; E = external, I = internal) use outlines traced from Vargus CAD models (11 A60, 16 AG60, 22 N60, plus 16ER 1.5ISO and G55). Other codes are scaled from the nearest size. SER/SEL holders (1212 F11, 1616 H16, 2020 K16, 2525 M16, 2525 M22, 3232 P22) and SNR/SNL bars (0010 K11, 0016 M16, 0020 Q16, 0025 R22) use head outlines traced from the matching Vargus holder drawings. Other threading holder sizes are drawn parametrically and sized to catalog minimum bores. Holder heads, pockets, 3D thicknesses, hardware, drill inserts and threading profiles are still approximations; an ISO designation alone does not establish their complete dimensions or compatibility. Check the actual manufacturer's drawings and enter the measured insert dimensions and holder envelope. In particular, round inserts with similar designations may have different diameters depending on the manufacturer: confirm the selected IC and radius. A custom polygon is only a 2D projection, not a complete 3D collision model. Simulation and clearance checks cannot certify tool fit or machine safety; independently verify the setup and prove out the program.

The catalog and wizard include generic 16×16, 12×12, 8×8 and 6×6 mm square-shank external turning, grooving and threading models in right, left and neutral orientations. These are schematic configurations, not verified products or insert-seat matches; some combinations may not exist or be usable. Verify the holder, insert dimensions, hand, reach and clearance against manufacturer drawings. Drills and internal boring bars use different holder geometry and are not represented by these square-shank models. Approving a collision finding hides its associated timeline markers; it does not remove collision data or make the setup safe. Restoring the finding restores its markers.

The current model supports drills of at least 2 mm diameter and grooving inserts at least 0.5 mm wide. Unsupported dimensions, inconsistent round-insert IC/radius, or a corner radius too large for the modeled insert are reported as errors rather than silently treated as valid tooling.

## FANUC 0T post

The FANUC 0T post assumes the manual's G-code system A conventions, two-block repetitive cycles and diameter programming for X by default. Eligible OD/ID roughing and facing use G71 and G72; G70 can reuse a matching uncompensated roughing contour. X-direction OD roughing posts a G72 contour cycle for each eligible region and explicit X plunges otherwise (see above). G71 Type I requires a monotonic contour; enable **FANUC 0T G71 Type II pocket roughing option** in Postprocessor Settings only when the control has the multiple repetitive cycle addition. Type II requires monotonic Z, at most ten pockets, zero Z finish allowance and standard roughing order. The option defaults off for existing posts and can be saved in projects, post JSON and INI files. OD roughing can use G71 for an axial region that begins at or ahead of the stock face and does not limit the radial cutting range; rest machining, other region windows and incompatible contours use expanded moves. The OD roughing inspector shows the selected output and an expansion reason where available; **Expanded moves** explicitly opts out of G71. Verify all cycles and tool clearances on the actual control before machining.

The NC backplotter models G72 as Type I roughing passes stepped from the cycle start toward the Z of the first contour block, each cut to the programmed contour, pulled off at 45° and followed by a pass along the contour. Controller-specific retract and pass-spacing details may differ. Verify the posted program against the control and machine setup.

Compatible chip-break drilling and face grooving use G74; compatible radial grooving and parting use G75. Full-retract drilling, incompatible dwell/slowdown or custom cycle settings remain expanded. G76 is used only when its controller-selected threading schedule and infeed can represent the requested settings; otherwise individual G32 passes are output. Threading requires adequate run-in and a clear exit or relief.

Rigid tapping uses M29/G84 (M29 P1/G84 for counter tapping) only when canned cycles are enabled. It requires the installed rigid-tapping option and machine-builder support; peck tapping is not posted for 0T because its format and synchronization have not been established for the machine. The app reports an error for unsupported or incomplete 0T paths and blocks copying, downloading and DNC transmission of a generated program with errors.

Check the target control's actual code system, X-axis parameters, installed options, tape format, work offsets, tool offsets, reference return behavior and machine-builder M-code mapping before use. The simulator approximates canned-cycle, G00 and compensation motion and is not proof of safe machine movement. Independently verify every program and use the machine builder's recommended prove-out procedure.

G70 reuse is limited to roughing and finishing operations with matching posted contours and feeds; otherwise the finish contour is posted separately. Cutter-clearance calculations and previews are approximations, not a guarantee of collision-free machining. The tool-clearance envelope is computed on a 2 micron axial grid, so contour features are resolved to roughly that precision; reliefs the cutter cannot enter are bridged and must be machined with a suitable tool. Independently verify the posted program and tool clearance before machining.


## Project website

The GitHub Pages landing page lives in `docs/` as a standalone static site, separate from the desktop app. It uses plain HTML, CSS and JavaScript with no build step. Images are local copies in `docs/assets/`; update those copies when replacing app screenshots or branding.

To publish, select **Settings > Pages > Build and deployment > Source > GitHub Actions**, then push changes to `docs/` on `main` or run the **Deploy project website** workflow manually. The project site will be at <https://EFlynn7778.github.io/AlphaTurn/>. The workflow publishes only `docs/`, not the app source.

The download buttons refresh from the latest public GitHub Release when available. If GitHub cannot be reached, the page displays the bundled v1.0.3 download links and a notice to check Releases. To preview locally, serve `docs/` with any static HTTP server.

## Development

Prerequisite: Node.js 22 or newer.

1. Install dependencies with `npm install`.
2. Run the browser app with `npm run dev`, or launch it in Electron with `npm run electron:dev`.

| Script | Purpose |
| --- | --- |
| `npm run typecheck` | TypeScript type-check (`tsc --noEmit`). |
| `npm run lint` | Type-check plus [oxlint](https://oxc.rs) (configured in `.oxlintrc.json`). |
| `npm test` | Unit tests and the G-code snapshot tests (`node:test` via `tsx`). |
| `npm run test:update-snapshots` | Regenerate the golden NC files after an intentional post/output change. |
| `npm run format` / `format:check` | Prettier (configured in `.prettierrc`). |
| `npm run check` | Lint, test and build — the same steps CI runs on every push and pull request. |

### Code structure

- `src/App.tsx` is only the shell: it calls `useAppController()`, shares the result through `WorkbenchContext`, and picks the active workspace.
- `src/workbench/useAppController.tsx` owns the project document state, derived data (compiled program, findings, simulation) and all handlers. Components read it with `useWorkbench()`.
- `src/app/store/uiStore.ts` is a Zustand store for window UI state: layout sizes, collapsed panels, menus, inspector tabs and open dialogs. `useUiState('key')` works like `useState`. That state is not part of the project, so it is not saved or undoable.
- `src/workbench/` holds the workspace components: `AppHeader`, `AppModals`, `tools/` (Tool Library workspace) and `program/` (flow list, viewport, inspectors). Each block type's inspector fields are in `program/ops/<Type>Section.tsx`.
- Engine code (`src/engine`), shared helpers (`src/app`, `src/utils`) and reusable widgets (`src/components`) do not depend on the workbench.

### G-code snapshot tests

`src/engine/postSnapshots.test.ts` compiles every built-in part preset through every shipped post and compares the result with the golden files in `src/engine/__snapshots__/`. Any change to posted output fails the test. When a change is intentional, run `npm run test:update-snapshots` and review the `.nc` diffs before committing them.

## Build for Windows

Run `npm run dist:win` on Windows. Electron Builder writes an NSIS installer (`AlphaTurn-Setup-<version>.exe`) and a portable executable (`AlphaTurn-Portable-<version>.exe`) to `release/`. Local builds are never published.

For a local Electron launch after building the renderer, run `npm run build` followed by `npm run electron`.

The header logo is `src/assets/AlphaTurn.png`; the Windows application and installer icon is `electron/assets/AlphaTurn.ico`. Replace these files and rebuild to update the branding.

### Publishing a release

Releases are built by the [Release workflow](.github/workflows/release.yml) when a version tag is pushed:

```bash
npm version patch          # or minor / major; bumps package.json and creates the v* tag
git push --follow-tags
```

The workflow checks that the tag matches `package.json`, runs lint and tests, then uploads the installer, portable executable, `latest.yml` and the blockmap to a GitHub Release in a single step. If signing secrets are not configured, the release is published unsigned.

### Code signing

Unsigned installers trigger Windows SmartScreen and "Unknown publisher" warnings. The build signs every executable with SHA-256 and an RFC 3161 timestamp whenever signing credentials are available, and skips signing otherwise. Configure one of these in **Settings → Secrets and variables → Actions** on GitHub:

| Method | Secrets | Variables |
| --- | --- | --- |
| Certificate file (`.pfx`) | `WIN_CSC_LINK` (base64-encoded `.pfx`), `WIN_CSC_KEY_PASSWORD` | — |
| [Azure Trusted Signing](https://learn.microsoft.com/azure/trusted-signing/) | `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | `AZURE_SIGNING_ENDPOINT`, `AZURE_CODE_SIGNING_ACCOUNT`, `AZURE_CERT_PROFILE`, `AZURE_PUBLISHER_NAME` |

Base64-encode a `.pfx` with `[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.pfx')) | Set-Clipboard`. For local signed builds, set the `CSC_LINK` and `CSC_KEY_PASSWORD` environment variables before `npm run dist:win`. When an update is signed, the updater refuses to install a later update that is not signed by the same publisher.
