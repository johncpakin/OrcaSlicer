#pragma once

// Prepare's "sync filaments" when Snapmaker's connection service has no printer: the same information, taken from the
// first online Snapmaker U1 the helper service knows (the printers on the Device tab). Inert unless Orca2::enabled().
//
// The slots this puts in PresetBundle::m_connect_machine_info_list are a snapshot taken when the user syncs. Any later
// update from the connection service replaces them as usual (and its disconnect clears them); the next sync with no
// printer from either source clears them, but only while the list still holds exactly what was put there here.

#include "Orca2MachineInfo.hpp"

#include <vector>

namespace Slic3r { namespace GUI { namespace Orca2 {

// UI thread. Whether the sync may ask the helper service: enabled() and the Device tab exists.
bool can_sync_from_device_page();

// Blocking, a few seconds at most; for the sync's worker thread. Asks the helper service for its printers
// (GET /api/v1/devices) and converts the one find_sync_device() picks. False when the service is not ready or not
// reachable, or has no such printer.
bool fetch_sync_machine_info(SyncMachineInfo& out);

// UI thread. Puts the slots in the preset bundle exactly as an update from the connection service does, and refreshes
// the presets and filament combo boxes when they changed (GUI_App::refresh_gateway_machine_slots_ui does the same).
void apply_sync_slots(std::vector<ConnectMachineInfo> slots);

// UI thread. Neither source has a printer: removes the slots apply_sync_slots() put there, if the list still holds
// exactly them, so a printer that went offline does not keep showing as loaded.
void clear_sync_slots();

}}} // namespace Slic3r::GUI::Orca2
