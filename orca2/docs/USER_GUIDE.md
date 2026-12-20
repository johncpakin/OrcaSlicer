# Library, Device and Journal: user guide

Three extra tabs for Snapmaker Orca that cover the parts of a print the slicer leaves out: where your models
live, what the printer and its filament are doing, and a record of everything you have printed.

The tabs sit in the order the work happens:

**Library → Prepare → Preview → Device → Journal**

Everything is stored on your own computer. The feature talks only to your own printers.

## Contents

1. [Turn it on](#1-turn-it-on)
2. [Connect your printer](#2-connect-your-printer)
3. [Library](#3-library)
4. [Device](#4-device)
5. [Filament and spools](#5-filament-and-spools)
6. [Journal](#6-journal)
7. [Questions and problems](#7-questions-and-problems)

## 1. Turn it on

The tabs are off until you switch them on.

1. Open **Preferences**.
2. On the General page, tick **Enable Library, Device and Journal tabs**.
3. Restart Snapmaker Orca.

The app now opens on the Library. To go back to the stock app, untick the setting and restart. Your library and
journal are kept and reappear if you turn it on again.

## 2. Connect your printer

1. Open the **Device** tab and choose **Add printer**.
2. Type the printer's address, for example `192.168.0.222`. On a Snapmaker U1 you can find it on the
   touchscreen under the network settings.
3. Choose **Test**. The printer is read once and the dialog says what it found. Choose **Done**.

The printer's past jobs are read from its own history, so the Journal is filled in as soon as it connects. You
can add more than one printer; see [Several printers](#several-printers).

Any Klipper printer that runs Moonraker can be added. The Snapmaker U1 gets extra support for its four
toolheads, spool tags and camera.

## 3. Library

The Library holds your models: STL, 3MF, STEP and OBJ files.

### Import a folder

1. Choose **Import…**.
2. Choose **Choose folder…** and pick the folder your models are in, or drop a folder on the dialog.

Everything inside is imported, and its subfolders become collections with the same names. The folder is watched
from then on: new and changed files are added by themselves. Your files are not moved or changed.

To import a few files without watching anything, use **Choose files…**.

Watched folders are listed under **Imported folders** in the sidebar. From there you can **Rescan** one,
**Reveal in Finder**, or **Stop watching** it.

### Find a model

- **Sidebar:** Awaiting review, Recently printed, Never printed and Favorites are ready-made views. Below them
  are your collections and tags.
- **Search:** type in the search box, or press `/`. It looks at names, tags, notes, source, filament and
  printer.
- **Filters:** narrow the list by format, material, printer, or whether a model has been printed, not printed,
  or failed.
- **Grid or List**, and three thumbnail sizes, are at the top right.

### Look at one model

Click a model. A panel opens on the right with:

- a 3D preview you can turn and zoom, its dimensions and volume, and whether it fits your printer's bed
- **Print profile that worked**: the settings of the last print of this model you marked as a pass
- **Filaments**: which toolhead on your printer has a matching filament loaded, and how much is left on it
- **Print history**: every print of this model, with a link to the Journal
- versions of the model, if you have added revised files with **+ Add version**

### Send a model to the slicer

- **Add to plate** puts the model on the plate of the project you have open. There is no file dialog.
- The arrow next to it has two more choices:
  - **Open in new project** starts a new project with the model and keeps your current presets.
  - **Open 3MF with its settings** opens a 3MF project the way its author saved it. This replaces the project
    you have open; you are asked to save first.

### Print again

**Print again** appears on a model that has a print you marked as a pass. If the sliced file from that print is
still available for the same printer, it goes straight to the send step. If not, the model opens in Prepare
with that print's settings, ready to slice.

### Keep it tidy

Right-click a model, or use its **…** menu, to rename it, add it to a collection, tag it, mark it as a
favourite, or show its prints in the Journal. If the same file was imported twice, **Review duplicates**
appears in the Library's **…** menu.

## 4. Device

The Device tab shows the printer while it works.

- **Camera.** On a U1 this is the printer's own camera. The badge says **Live** when the picture is current and
  shows the picture's age when it is not.
- **Current job.** The file name, layer, time left and expected finish time, with **Pause** and **Stop**.
- **Temperature.** A chart of the last hour for the active nozzle, the bed and the parked nozzles.
- **Toolheads.** One card for each, described in [Filament and spools](#5-filament-and-spools).
- **Heated bed and chamber.** Temperatures, a bed target you can set, and **Bed level map**.
- **Recent prints.** The last jobs on this printer, each with **Print again** and its timelapse if one was
  recorded.
- **Move, Speed and cooling.** Jog the axes, home them, and change print speed and fans.

### What is locked while printing

Moving the axes and the filament actions are locked during a print. Pause the print to use them. Homing Z,
picking up a tool and calibration need the printer to be idle, because over a paused print they could hit the
part.

### What the printer will refuse

Each command is checked before it is sent, and a refused command tells you why. Common reasons:

- the printer is in the wrong state, for example Resume when nothing is paused
- an axis has not been homed yet
- a move would go outside the printer's travel
- the nozzle is too cold to extrude
- a temperature is above the limit set in the printer's own configuration

Some actions are left out on the U1 because no safe command for them has been confirmed: loading and unloading
filament, parking a tool, and switching defect detection or timelapse on and off. Use the printer's touchscreen
for those.

### Several printers

When more than one printer has been added, the Device tab opens on **Devices**, with one pane for each printer
showing its camera, job, toolheads and temperatures. Choose **Open** on a pane for the full view, and
**All devices** to come back. A printer that is switched off is shown as **Offline** with a **Reconnect**
button, and does not slow the others down.

To remove a printer, use the **…** menu on its pane and choose **Remove printer…**. Its prints stay in the
Journal, and nothing changes on the printer itself.

## 5. Filament and spools

There is no spool list to fill in. Each toolhead card on the Device tab shows the spool that is on it, and the
amount left goes down after every print.

### Spools with a tag

Snapmaker spools, and others with an RFID tag the U1 can read, are recognised by the tag.

1. Load the spool. Its card shows the material, colour and maker, and the temperatures stored on the tag.
2. The first time a tag is seen, the card asks **New or used spool?**
   - **New** starts it at the full weight on the tag.
   - **Used** asks how many grams are left.
3. From then on you do nothing. Each print is subtracted from the spool on the toolhead that printed it.

If you take a spool off and load it again later, it carries on from where it was.

### Spools without a tag

A spool with no tag shows what was set on the printer for that toolhead, and its temperatures come from the
generic preset for that material.

1. Choose **New** and enter the full weight, or **Used** and enter the grams left.
2. Optionally choose **Edit** next to Maker and type who made it.

It is then tracked the same way as a tagged spool. Because there is no tag to recognise it by, tell the card
again when you swap it for a different spool.

### Correct an amount

Choose **Update** on the card and type the grams left. Weighing the spool and subtracting the empty reel's
weight gives the best figure.

### How the amount is worked out

- The slicer writes how many grams each filament uses into the print file. After a finished job that amount is
  taken from the spool on the toolhead that printed it.
- A cancelled or failed print is charged only for the share of filament the printer reports it used.
- A job is never charged twice, and jobs that ran while Snapmaker Orca was closed are charged the next time it
  starts.
- When the amount turns amber, the spool is running low.

## 6. Journal

The Journal records every slice and every print. Nothing is typed in.

### What gets recorded

- **A slice** is recorded when slicing finishes, with its settings and the estimated time and filament.
- **A print** is recorded from the printer's own job history. Prints started from the touchscreen, and prints
  that finished while Snapmaker Orca was closed, are included.

### Read the list

- **Timeline** lists entries by day. Each row shows the model, printer, layer height and preset, the actual
  time against the estimate, the weight, and the outcome.
- **By part** groups the same entries by model: how many runs, how many were good, and the total time and
  filament.
- The sidebar filters by kind, outcome, printer and filament. The buttons above the list set the period.
- The bar at the top totals the period: entries, pass rate, hours printed, filament and its cost.

### Open one entry

Click a row. The panel shows the actual time against the estimate, layers, filament in grams and metres, the
cost, the slicer settings that were used and what was changed from the preset, the filament used on each
toolhead, and the timelapse if the printer recorded one.

### Give a verdict

Finished prints wait under **Needs your verdict**. Open one and choose **Pass**, **Partial** or **Fail**, or
use **Review** to go through them in turn.

A pass matters in three places:

- it becomes the baseline for that model, and later prints show which settings differ from it
- it fills in **Print profile that worked** in the Library
- it is what **Print again** reprints

### Cost

Cost uses a price per kilogram. The default is shown in the bar at the top of the Journal.

## 7. Questions and problems

**The tabs are not there.**
Check that the setting in Preferences is ticked, then restart Snapmaker Orca. The setting only takes effect
after a restart.

**The printer shows as Offline.**
Check that it is switched on and on the same network as your computer, then choose **Reconnect**. If its
address has changed, use **Change printer address…** in the Journal's **…** menu. On macOS,
allow Snapmaker Orca to find devices on your local network if the system asks.

**A print is missing from the Journal.**
Prints are read from the printer's history, so the printer must be reachable. The Journal shows when it last
synced at the top right. Prints deleted from the printer's own history before the printer was added cannot be
recovered.

**The spool amount looks wrong.**
Choose **Update** on the toolhead card and type the real figure. A cancelled print is charged by estimate, so
a spool with many cancelled prints drifts more than one without.

**The camera shows an old picture.**
The U1 only refreshes its camera picture while its monitor is running. The badge shows the picture's age.

**Where is my data?**
In the `orca2` folder inside Snapmaker Orca's settings folder. The database is `orca2/db/orca2.sqlite`, and
copies of imported models and thumbnails are under `orca2/blobs`. Back up that folder to keep your library and
journal.

**Does it change my printer's settings or my slicer profiles?**
No. It reads from the printer and sends only the commands you choose on the Device tab. It does not change
slicer presets.

**Does anything leave my computer?**
No. The helper listens on your own computer only and talks only to the printers you add.
