namespace FireDrone.Backend.DTOs;

/// <summary>Sent by the Python drone layer.</summary>
public record DroneTelemetryDto(string DroneId, double X, double Y, double Z, double Battery, string State);
