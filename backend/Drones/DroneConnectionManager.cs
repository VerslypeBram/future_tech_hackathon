using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text.Json;
using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Drones;

/// <summary>One /drones WebSocket (the Python drone layer). Sends are serialized.</summary>
public sealed class DroneConnection
{
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    public WebSocket Socket { get; }
    public HashSet<string> Ids { get; } = new();

    public DroneConnection(WebSocket socket) => Socket = socket;

    public async Task SendAsync(object message, CancellationToken ct)
    {
        if (Socket.State != WebSocketState.Open) return;
        var bytes = JsonSerializer.SerializeToUtf8Bytes(message, message.GetType(), DroneJson.Options);
        await _sendLock.WaitAsync(ct);
        try
        {
            if (Socket.State == WebSocketState.Open)
                await Socket.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
        }
        finally { _sendLock.Release(); }
    }
}

public static class DroneJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
}

/// <summary>Tracks open /drones sockets and which drone id lives on which socket. Also the heartbeat sender.</summary>
public class DroneConnectionManager : IHeartbeatTarget
{
    private readonly ConcurrentDictionary<DroneConnection, byte> _connections = new();
    private readonly ConcurrentDictionary<string, DroneConnection> _byDrone = new();

    public void Add(DroneConnection c) => _connections[c] = 0;

    public void BindDrone(DroneConnection c, string id)
    {
        c.Ids.Add(id);
        _byDrone[id] = c;
    }

    public void Remove(DroneConnection c)
    {
        _connections.TryRemove(c, out _);
        foreach (var id in c.Ids)
            _byDrone.TryRemove(new KeyValuePair<string, DroneConnection>(id, c));
    }

    public bool Owns(string id) => _byDrone.ContainsKey(id);
    public int ConnectionCount => _connections.Count;

    public async Task<bool> SendToDroneAsync(string id, object message, CancellationToken ct)
    {
        if (!_byDrone.TryGetValue(id, out var c)) return false;
        try { await c.SendAsync(message, ct); return true; }
        catch (WebSocketException) { return false; }
    }

    /// <summary>
    /// A socket gets a heartbeat as long as at least one of its drones is not cut.
    /// (The heartbeat is per socket on the wire; with one drone per socket cut_link is exact,
    /// with a shared socket the drone layer must apply cut_link per id.)
    /// </summary>
    public async Task SendHeartbeatAsync(long t, Func<string, bool> isCut, CancellationToken ct)
    {
        foreach (var c in _connections.Keys)
        {
            var ids = c.Ids.ToArray();
            if (ids.Length > 0 && ids.All(isCut)) continue; // every drone on this socket is cut
            try { await c.SendAsync(new HeartbeatDto(t), ct); }
            catch (WebSocketException) { /* socket handler cleans up */ }
        }
    }
}
