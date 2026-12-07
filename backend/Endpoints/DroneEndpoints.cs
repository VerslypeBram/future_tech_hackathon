using Ignis.Backend.Drones;
using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Endpoints;

public static class DroneEndpoints
{
    /// <summary>Plain WebSocket /drones for the Python drone layer (not SignalR).</summary>
    public static IEndpointRouteBuilder MapDroneEndpoints(this IEndpointRouteBuilder app)
    {
        app.Map("/drones", async (HttpContext ctx, DroneSocketHandler handler, ILogger<DroneSocketHandler> log) =>
        {
            if (!ctx.WebSockets.IsWebSocketRequest)
            {
                log.LogWarning("/drones: not a WebSocket request. {Method} {Protocol} Connection='{Conn}' Upgrade='{Upg}' Sec-WebSocket-Key={HasKey}",
                    ctx.Request.Method, ctx.Request.Protocol,
                    ctx.Request.Headers.Connection.ToString(), ctx.Request.Headers.Upgrade.ToString(),
                    ctx.Request.Headers.ContainsKey("Sec-WebSocket-Key"));
                ctx.Response.StatusCode = StatusCodes.Status400BadRequest;
                await ctx.Response.WriteAsync("WebSocket expected");
                return;
            }

            using var socket = await ctx.WebSockets.AcceptWebSocketAsync();
            await handler.HandleAsync(socket, ctx.RequestAborted);
        });

        // Dev helpers to command drones by hand (mock or real), e.g.
        //   curl -X POST localhost:5000/dev/drones/cf2/takeoff
        //   curl -X POST "localhost:5000/dev/drones/cf2/goto?x=8&y=6&z=1&duration=3"
        //   curl -X POST localhost:5000/dev/drones/cf2/land
        var dev = app.MapGroup("/dev/drones");
        dev.MapGet("/", (IDroneRegistry registry) => registry.GetAll()
            .Select(i => new { i.Id, i.LinkOk, i.Lost, i.HeartbeatCut, i.LastSeen, i.Telemetry }));
        dev.MapPost("/{id}/takeoff", async (string id, IDroneControl c, double height = 1.0, double duration = 2.0) =>
        { await c.TakeoffAsync(id, height, duration); return Results.Accepted(); });
        dev.MapPost("/{id}/goto", async (string id, IDroneControl c, double x, double y, double z = 1.0, double yaw = 0, double duration = 2.0) =>
        { await c.GoToAsync(id, x, y, z, yaw, duration); return Results.Accepted(); });
        dev.MapPost("/{id}/land", async (string id, IDroneControl c) =>
        { await c.LandAsync(id); return Results.Accepted(); });
        dev.MapPost("/{id}/stop", async (string id, IDroneControl c) =>
        { await c.StopAsync(id); return Results.Accepted(); });
        dev.MapPost("/{id}/led", async (string id, string rgb, IDroneControl c) =>
        { await c.SetLedAsync(id, rgb); return Results.Accepted(); });
        return app;
    }
}
