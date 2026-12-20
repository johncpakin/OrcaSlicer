# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""HTTP routes and the background printer poller of the filament inventory (inventory.py).

Kept out of app.py so the inventory is one self-contained block there; create_app passes in its
``call``/``respond``/``_body``/``_error_response`` helpers so errors map exactly as everywhere else.
"""

import asyncio
import logging

import anyio
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .inventory import PrinterUnreachable

log = logging.getLogger("orca2d.inventory")


async def publish(inventory, hub):
    for kind, data in inventory.drain_events():
        await hub.publish(kind, **data)


def routes(api, inventory, hub, call, respond, read_body, error_response):
    async def run(fn, *args, status=200):
        result = await call(fn, *args)
        await publish(inventory, hub)
        return respond(result, status)

    def with_body(handler):
        async def endpoint(request):
            try:
                body = await read_body(request)
            except ValueError as error:
                return error_response(error)
            return await handler(request, body)
        endpoint.__name__ = handler.__name__
        return endpoint

    async def spools_list(request):
        include = request.query_params.get("include_archived") in ("1", "true")
        return respond({"items": await anyio.to_thread.run_sync(inventory.list_spools, include)})

    @with_body
    async def spools_create(request, body):
        return await run(inventory.create_spool, body, status=201)

    async def spool_detail(request):
        return await run(inventory.get_spool, request.path_params["id"])

    @with_body
    async def spool_update(request, body):
        return await run(inventory.update_spool, request.path_params["id"], body)

    async def spool_delete(request):
        hard = request.query_params.get("hard") in ("1", "true")
        return await run(inventory.delete_spool, request.path_params["id"], hard)

    @with_body
    async def spool_weigh(request, body):
        if body.get("remaining_g") is None:
            return error_response(ValueError("remaining_g is required"))
        return await run(inventory.weigh, request.path_params["id"], body["remaining_g"])

    @with_body
    async def spool_load(request, body):
        if body.get("printer_id") is None or body.get("toolhead") is None:
            return error_response(ValueError("printer_id and toolhead are required"))
        return await run(inventory.load, request.path_params["id"], body["printer_id"], body["toolhead"])

    async def spool_unload(request):
        return await run(inventory.unload, request.path_params["id"])

    async def spool_usage(request):
        result = await call(inventory.usage, request.path_params["id"])
        return respond(result if isinstance(result, Response) else {"items": result})

    async def toolheads(request):
        return respond({"items": await anyio.to_thread.run_sync(inventory.toolheads)})

    @with_body
    async def printers_sync(request, body):
        """Register (base_url) and sync one printer now, or sync every Moonraker printer."""
        def work():
            if body.get("base_url"):
                printer = inventory.printer_for_url(body["base_url"], body.get("name"))
                return inventory.sync_printer(printer, force_history=True), []
            return inventory.sync_all()
        try:
            items, failures = await anyio.to_thread.run_sync(work)
        except PrinterUnreachable as error:
            return JSONResponse({"error": "printer unreachable", "detail": str(error)}, status_code=502)
        except Exception as error:  # noqa: BLE001 - mapped like every other route
            return error_response(error)
        finally:
            await publish(inventory, hub)
        if failures and len(failures) == len(inventory.moonraker_printers()):
            return JSONResponse({"error": "printer unreachable", "detail": "; ".join(f["detail"] for f in failures)},
                                status_code=502)
        return JSONResponse({"items": items})

    return [
        Route(api + "/spools", spools_list),
        Route(api + "/spools", spools_create, methods=["POST"]),
        Route(api + "/spools/{id:int}", spool_detail),
        Route(api + "/spools/{id:int}", spool_update, methods=["PATCH"]),
        Route(api + "/spools/{id:int}", spool_delete, methods=["DELETE"]),
        Route(api + "/spools/{id:int}/weigh", spool_weigh, methods=["POST"]),
        Route(api + "/spools/{id:int}/load", spool_load, methods=["POST"]),
        Route(api + "/spools/{id:int}/unload", spool_unload, methods=["POST"]),
        Route(api + "/spools/{id:int}/usage", spool_usage),
        Route(api + "/toolheads", toolheads),
        Route(api + "/printers/sync", printers_sync, methods=["POST"]),
    ]


async def poll(inventory, hub, interval, also=()):
    """Sync every Moonraker printer every ``interval`` seconds, then run each ``also`` coroutine
    function (the device status refresh) in the same cycle. A printer that is off is normal:
    sync_all logs it at debug level and the loop carries on."""
    while True:
        for step in (lambda: anyio.to_thread.run_sync(inventory.sync_all), lambda: publish(inventory, hub), *also):
            try:
                await step()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 - the poller must outlive any one bad sync
                log.exception("printer poll failed")
        await asyncio.sleep(interval)
