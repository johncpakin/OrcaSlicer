# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""HTTP routes of the device module (device.py), grouped like inventory_api.py: create_app passes in
its ``call``/``respond``/``_body``/``_error_response`` helpers so errors map as everywhere else."""

import logging

import anyio
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .device import DeviceError
from .inventory import PrinterError, PrinterUnreachable

log = logging.getLogger("orca2d.device")


def _device_error(error):
    if isinstance(error, DeviceError):
        return JSONResponse({"error": error.error, "detail": error.detail}, status_code=error.status)
    if isinstance(error, PrinterUnreachable):
        return JSONResponse({"error": "printer unreachable", "detail": str(error)}, status_code=502)
    if isinstance(error, PrinterError):
        return JSONResponse({"error": "printer error", "detail": str(error)}, status_code=502)
    return None


async def publish(hub, summaries):
    for summary in summaries:
        await hub.publish("device.status", id=summary["id"], device=summary)


def routes(api, devices, hub, call, respond, read_body, error_response):
    async def run(fn, *args):
        try:
            return await anyio.to_thread.run_sync(lambda: fn(*args))
        except Exception as error:  # noqa: BLE001
            return _device_error(error) or error_response(error)   # NotFound/ValueError as in app.py

    def query_int(request, name, default):
        value = request.query_params.get(name)
        return default if value in (None, "") else int(value)

    async def devices_list(request):
        return respond({"items": await anyio.to_thread.run_sync(devices.list)})

    async def device_detail(request):
        return respond(await run(devices.detail, request.path_params["id"]))

    async def device_temperatures(request):
        try:
            minutes = query_int(request, "minutes", 60)
        except ValueError as error:
            return error_response(error)
        return respond(await run(devices.temperatures, request.path_params["id"], minutes))

    async def device_bed_mesh(request):
        return respond(await run(devices.bed_mesh, request.path_params["id"]))

    async def device_calibration(request):
        return respond(await run(devices.calibration, request.path_params["id"]))

    async def device_history(request):
        try:
            limit = query_int(request, "limit", 10)
        except ValueError as error:
            return error_response(error)
        refresh = request.query_params.get("refresh") in ("1", "true")
        return respond(await run(devices.history, request.path_params["id"], limit, refresh))

    def image(result):
        if isinstance(result, Response):
            return result
        body, media_type = result
        return Response(body, media_type=media_type or "application/octet-stream",
                        headers={"Cache-Control": "private, no-cache"})

    async def device_thumbnail(request):
        return image(await run(devices.thumbnail, request.path_params["id"], request.query_params.get("path")))

    async def device_snapshot(request):
        return image(await run(devices.snapshot, request.path_params["id"]))

    async def device_action(request):
        try:
            body = await read_body(request)
        except ValueError as error:
            return error_response(error)
        result = await run(devices.act, request.path_params["id"], body)
        if isinstance(result, Response):
            return result
        try:   # reflect the change right away instead of at the next poll
            await publish(hub, await anyio.to_thread.run_sync(devices.poll, [request.path_params["id"]]))
        except Exception:  # noqa: BLE001 - the action itself succeeded
            log.exception("device refresh after action failed")
        return JSONResponse(result)

    async def device_remove(request):
        result = await run(devices.remove, request.path_params["id"])
        if isinstance(result, Response):
            return result
        for spool_id in result["unloaded_spools"]:
            await hub.publish("inventory.spool", id=spool_id, event="unloaded")
        await hub.publish("device.status", id=result["id"], device=None, removed=True)   # open screens re-read the list
        return JSONResponse(result)

    return [
        Route(api + "/devices", devices_list),
        Route(api + "/devices/{id:int}", device_detail),
        Route(api + "/devices/{id:int}", device_remove, methods=["DELETE"]),
        Route(api + "/devices/{id:int}/temperatures", device_temperatures),
        Route(api + "/devices/{id:int}/bed_mesh", device_bed_mesh),
        Route(api + "/devices/{id:int}/calibration", device_calibration),
        Route(api + "/devices/{id:int}/history", device_history),
        Route(api + "/devices/{id:int}/thumbnail", device_thumbnail),
        Route(api + "/devices/{id:int}/camera/snapshot", device_snapshot),
        Route(api + "/devices/{id:int}/actions", device_action, methods=["POST"]),
    ]
