#pragma once

// Slicer events for the optional Journal (see Orca2Service.hpp): each call turns one host event into a JSON POST to
// the helper service's /events/<kind> route. Everything is inert unless Orca2::enabled(): the first thing every call
// does is that check, and with the feature off nothing else runs.
//
// Calls are made on the UI thread and never block it: the request is handed to one worker thread, which drops it
// quietly when the service is not ready. Events are best effort; a lost event only means a missing Journal row.

#include <string>

namespace Slic3r { namespace GUI {

class PartPlate;
class Plater;

namespace Orca2 { namespace Events {

// A plate finished slicing successfully (Plater::priv::on_process_completed). When the same pass also wrote the
// G-code to a file chosen by the user, exported is true and export_path is that file as the user picked it (before
// the print statistics placeholders are applied); that pass is reported as an export instead of a slice.
void slice_finished(Plater& plater, PartPlate& plate, bool exported, const std::string& export_path);

// A project file was written and became the current project (Plater::export_3mf, not backups or .gcode.3mf).
void project_saved(const std::string& project_path);

// The send-to-printer dialog was opened for gcode_path, or reported that the upload finished.
void upload_started(const std::string& gcode_path, const std::string& upload_name);
void upload_finished(const std::string& gcode_path, const std::string& upload_name);

// Drops queued events, cancels a request in flight and joins the worker. Called by Service::stop(); idempotent.
// Later calls above are dropped for the rest of the session.
void shutdown();

}} // namespace Orca2::Events

}} // namespace Slic3r::GUI
