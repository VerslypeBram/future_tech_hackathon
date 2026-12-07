using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>What the drone's (simulated) sensors read: temperature in degrees C and carbon monoxide in ppm.</summary>
public record SensorReading(double TempC, double CoPpm);

public record SensorOptions
{
    public double AmbientTempC { get; init; } = 21.0;
    /// <summary>Extra degrees at heat intensity 1.0 (so 0.5 heat is about +90 degrees).</summary>
    public double TempPerHeat { get; init; } = 180.0;
    /// <summary>Smoke adds a little warmth too.</summary>
    public double TempPerSmoke { get; init; } = 10.0;
    /// <summary>CO produced by smoke at intensity 1.0.</summary>
    public double CoPerSmoke { get; init; } = 300.0;
    /// <summary>Toxic gas at intensity 1.0.</summary>
    public double CoPerGas { get; init; } = 1000.0;
    public double MaxTempC { get; init; } = 250.0;
    public double MaxCoPpm { get; init; } = 2000.0;
}

/// <summary>
/// Simulated sensor readings (heat / CO are NOT real sensors in the demo, say so in the pitch).
/// Pure: derived from the hazards in the drone's own cell, so a drone reads more when it flies nearer to a fire.
/// </summary>
public class SensorModel
{
    private readonly SensorOptions _opt;

    public SensorModel(SensorOptions? options = null) => _opt = options ?? new SensorOptions();

    public SensorReading Read(World world, double x, double y)
    {
        var (cx, cy) = world.CellOf(x, y);

        var heat = world.GetIntensity(HazardType.Heat, cx, cy);
        var smoke = world.GetIntensity(HazardType.Smoke, cx, cy);
        var gas = world.GetIntensity(HazardType.Gas, cx, cy);
        var fire = world.GetIntensity(HazardType.Fire, cx, cy);

        // a drone right above the flames reads at least the fire's own heat
        var effectiveHeat = Math.Max(heat, fire);

        var temp = _opt.AmbientTempC + effectiveHeat * _opt.TempPerHeat + smoke * _opt.TempPerSmoke;
        var co = smoke * _opt.CoPerSmoke + gas * _opt.CoPerGas;

        return new SensorReading(
            Math.Round(Math.Min(temp, _opt.MaxTempC), 1),
            Math.Round(Math.Min(co, _opt.MaxCoPpm), 1));
    }

    public SensorReading Read(World world, DronePose drone) => Read(world, drone.X, drone.Y);
}
