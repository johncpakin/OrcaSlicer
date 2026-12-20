# SPDX-License-Identifier: AGPL-3.0-or-later
"""Native "choose a folder" dialog. The web UI cannot get a folder path from a browser file input, and Orca's
webview file panel only picks files, so orca2d (a local process of the same user) asks the OS directly."""
import shutil
import subprocess
import sys

PROMPT = "Choose a folder of 3D models"


def _command():
    if sys.platform == "darwin":
        return ["osascript", "-e", "activate", "-e", f'POSIX path of (choose folder with prompt "{PROMPT}")']
    if sys.platform == "win32":
        script = ("Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; "
                  f"$d.Description = '{PROMPT}'; if ($d.ShowDialog() -eq 'OK') {{ $d.SelectedPath }}")
        return ["powershell", "-NoProfile", "-STA", "-Command", script]
    if shutil.which("zenity"):
        return ["zenity", "--file-selection", "--directory", f"--title={PROMPT}"]
    if shutil.which("kdialog"):
        return ["kdialog", "--getexistingdirectory", ".", "--title", PROMPT]
    raise ValueError("no folder dialog available on this system (install zenity or kdialog)")


def pick_folder():
    """The chosen folder path, or None when the dialog was cancelled."""
    done = subprocess.run(_command(), capture_output=True, text=True, check=False)
    return done.stdout.strip() or None
