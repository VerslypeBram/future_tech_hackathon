using Ignis.Backend.Drones;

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
        return app;
    }
}
