using Xunit;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Ignis.Backend.Interfaces;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Ignis.Backend.Tests;

/// <summary>Plays the Python drone layer: a fake WebSocket client against the real /drones endpoint.</summary>
public class DroneSocketTests : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly WebApplicationFactory<Program> _factory;

    public DroneSocketTests(WebApplicationFactory<Program> factory) => _factory = factory;

    private async Task<WebSocket> ConnectAsync()
    {
        var client = _factory.Server.CreateWebSocketClient();
        return await client.ConnectAsync(new Uri(_factory.Server.BaseAddress, "/drones"), CancellationToken.None);
    }

    private static Task SendAsync(WebSocket ws, object message)
        => ws.SendAsync(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(message)),
            WebSocketMessageType.Text, true, CancellationToken.None);

    private static Task HelloAsync(WebSocket ws, params string[] ids)
        => SendAsync(ws, new { type = "hello", ids });

    private static Task TelemetryAsync(WebSocket ws, string id, double x = 1, double y = 2, double z = 1)
        => SendAsync(ws, new
        {
            type = "telemetry", id, x, y, z, vx = 0, vy = 0, vz = 0, yaw = 0, battery = 0.9,
            ranger = new { front = 1.0, back = 1.0, left = 1.0, right = 1.0, up = 1.0 },
            flowZ = z, hlState = "FLYING", led = "#00ff00"
        });

    /// <summary>Next JSON frame, or null if nothing arrives within the timeout.</summary>
    private static async Task<JsonElement?> ReceiveAsync(WebSocket ws, TimeSpan timeout)
    {
        using var cts = new CancellationTokenSource(timeout);
        var buffer = new byte[8192];
        try
        {
            var result = await ws.ReceiveAsync(buffer, cts.Token);
            if (result.MessageType == WebSocketMessageType.Close) return null;
            return JsonDocument.Parse(Encoding.UTF8.GetString(buffer, 0, result.Count)).RootElement.Clone();
        }
        catch (OperationCanceledException) { return null; }
    }

    private static async Task<JsonElement?> ReceiveOfTypeAsync(WebSocket ws, string type, TimeSpan timeout)
    {
        var end = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < end)
        {
            var msg = await ReceiveAsync(ws, end - DateTime.UtcNow);
            if (msg is { } m && m.GetProperty("type").GetString() == type) return m;
        }
        return null;
    }

    [Fact]
    public async Task Heartbeats_arrive_at_2_to_5_hz()
    {
        using var ws = await ConnectAsync();
        await HelloAsync(ws, "t-hb");

        var count = 0;
        var end = DateTime.UtcNow + TimeSpan.FromSeconds(1.2);
        while (DateTime.UtcNow < end)
        {
            var msg = await ReceiveAsync(ws, TimeSpan.FromMilliseconds(500));
            if (msg is { } m && m.GetProperty("type").GetString() == "heartbeat") count++;
        }

        Assert.InRange(count, 2, 8); // ~5 Hz
    }

    [Fact]
    public async Task Hello_and_telemetry_are_stored_in_the_registry()
    {
        using var ws = await ConnectAsync();
        await HelloAsync(ws, "t-reg");
        await TelemetryAsync(ws, "t-reg", x: 3.5, y: 6.0, z: 1.0);
        await Task.Delay(300);

        var registry = _factory.Services.GetRequiredService<IDroneRegistry>();
        var info = registry.Get("t-reg");

        Assert.NotNull(info);
        Assert.True(info!.LinkOk);
        Assert.NotNull(info.LastSeen);
        Assert.Equal(3.5, info.Telemetry!.X);
        Assert.Equal(6.0, info.Telemetry.Y);
    }

    [Fact]
    public async Task Drone_commands_are_sent_as_drone_cmd_frames()
    {
        using var ws = await ConnectAsync();
        await HelloAsync(ws, "t-cmd");
        await Task.Delay(200);

        var control = _factory.Services.GetRequiredService<IDroneControl>();
        await control.TakeoffAsync("t-cmd", height: 1.5);
        await control.GoToAsync("t-cmd", 5, 6, 1, duration: 3);

        var takeoff = await ReceiveOfTypeAsync(ws, "drone_cmd", TimeSpan.FromSeconds(2));
        Assert.NotNull(takeoff);
        Assert.Equal("t-cmd", takeoff!.Value.GetProperty("id").GetString());
        Assert.Equal("takeoff", takeoff.Value.GetProperty("cmd").GetString());
        Assert.Equal(1.5, takeoff.Value.GetProperty("args").GetProperty("height").GetDouble());

        var goTo = await ReceiveOfTypeAsync(ws, "drone_cmd", TimeSpan.FromSeconds(2));
        Assert.NotNull(goTo);
        Assert.Equal("go_to", goTo!.Value.GetProperty("cmd").GetString());
        Assert.Equal(5, goTo.Value.GetProperty("args").GetProperty("x").GetDouble());
    }

    [Fact]
    public async Task Cut_link_stops_heartbeats_and_marks_the_drone_lost_after_2_seconds()
    {
        using var ws = await ConnectAsync();
        await HelloAsync(ws, "t-cut");
        await TelemetryAsync(ws, "t-cut");
        Assert.NotNull(await ReceiveOfTypeAsync(ws, "heartbeat", TimeSpan.FromSeconds(1))); // alive first

        var registry = _factory.Services.GetRequiredService<IDroneRegistry>();
        registry.CutLink("t-cut");
        await Task.Delay(100);
        while (await ReceiveAsync(ws, TimeSpan.FromMilliseconds(50)) is not null) { } // drain queued frames

        // no heartbeat any more
        Assert.Null(await ReceiveOfTypeAsync(ws, "heartbeat", TimeSpan.FromSeconds(1)));
        Assert.False(registry.Get("t-cut")!.LinkOk);

        // the drone keeps sending telemetry but is LOST 2 s after the cut
        await Task.Delay(1500);
        await TelemetryAsync(ws, "t-cut");
        var info = registry.Get("t-cut")!;
        Assert.True(info.HeartbeatCut);
        Assert.True(info.Lost);
    }

    [Fact]
    public async Task Silent_drone_is_lost_after_2_seconds_without_telemetry()
    {
        using var ws = await ConnectAsync();
        await HelloAsync(ws, "t-silent");
        await TelemetryAsync(ws, "t-silent");
        await Task.Delay(300);

        var registry = _factory.Services.GetRequiredService<IDroneRegistry>();
        Assert.False(registry.Get("t-silent")!.Lost);

        await Task.Delay(2300);
        Assert.True(registry.Get("t-silent")!.Lost);
    }
}
