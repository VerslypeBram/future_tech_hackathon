using System.Net.WebSockets;
using System.Text.Json;
using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Drones;

/// <summary>Handles one /drones WebSocket: parses "hello" and "telemetry" text frames from the drone layer.</summary>
public class DroneSocketHandler
{
    private readonly DroneConnectionManager _connections;
    private readonly IDroneRegistry _registry;
    private readonly ILogger<DroneSocketHandler> _logger;

    public DroneSocketHandler(DroneConnectionManager connections, IDroneRegistry registry, ILogger<DroneSocketHandler> logger)
    {
        _connections = connections;
        _registry = registry;
        _logger = logger;
    }

    public async Task HandleAsync(WebSocket socket, CancellationToken ct)
    {
        var conn = new DroneConnection(socket);
        _connections.Add(conn);
        _logger.LogInformation("/drones: connection opened");

        try
        {
            while (socket.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                var text = await ReceiveTextAsync(socket, ct);
                if (text is null) break; // closed
                Process(conn, text);
            }
        }
        catch (OperationCanceledException) { }
        catch (WebSocketException ex)
        {
            _logger.LogInformation("/drones: socket error ({Message})", ex.Message);
        }
        finally
        {
            _connections.Remove(conn);
            _logger.LogInformation("/drones: connection closed (drones: {Ids})", string.Join(",", conn.Ids));
            if (socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
            {
                try { await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, null, CancellationToken.None); }
                catch (Exception ex) when (ex is WebSocketException or ObjectDisposedException or IOException) { }
            }
        }
    }

    private void Process(DroneConnection conn, string text)
    {
        try
        {
            using var doc = JsonDocument.Parse(text);
            var type = doc.RootElement.TryGetProperty("type", out var t) ? t.GetString() : null;

            switch (type)
            {
                case "hello":
                    var hello = doc.RootElement.Deserialize<HelloDto>(DroneJson.Options);
                    if (hello?.Ids is null) return;
                    foreach (var id in hello.Ids)
                    {
                        _connections.BindDrone(conn, id);
                        _registry.Register(id);
                    }
                    _logger.LogInformation("/drones: hello {Ids}", string.Join(",", hello.Ids));
                    break;

                case "telemetry":
                    var tel = doc.RootElement.Deserialize<TelemetryDto>(DroneJson.Options);
                    if (tel is null || string.IsNullOrEmpty(tel.Id)) return;
                    if (!conn.Ids.Contains(tel.Id)) _connections.BindDrone(conn, tel.Id); // tolerate missing hello
                    _registry.ApplyTelemetry(tel);
                    break;

                default:
                    _logger.LogWarning("/drones: unknown message type {Type}", type ?? "(none)");
                    break;
            }
        }
        catch (JsonException ex)
        {
            _logger.LogWarning("/drones: invalid JSON ignored ({Message})", ex.Message);
        }
    }

    private static async Task<string?> ReceiveTextAsync(WebSocket socket, CancellationToken ct)
    {
        var buffer = new byte[8192];
        using var ms = new MemoryStream();
        WebSocketReceiveResult result;
        do
        {
            result = await socket.ReceiveAsync(buffer, ct);
            if (result.MessageType == WebSocketMessageType.Close) return null;
            ms.Write(buffer, 0, result.Count);
        } while (!result.EndOfMessage);

        return System.Text.Encoding.UTF8.GetString(ms.ToArray());
    }
}
