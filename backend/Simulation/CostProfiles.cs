using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

public enum RouteProfile
{
    /// <summary>Escorting people out: avoid everything, smoke and heat are expensive.</summary>
    Civilian,
    /// <summary>Guiding firefighters in: protective gear, light smoke is cheap.</summary>
    Firefighter
}

/// <summary>Extra cost per cell for each hazard at intensity 1 (cell cost = 1 + sum, fire = blocked).</summary>
public record CostProfile(double SmokeLinear, double SmokeQuadratic, double HeatPerUnit, double GasPerUnit)
{
    public static readonly CostProfile Civilian = new(SmokeLinear: 8, SmokeQuadratic: 12, HeatPerUnit: 25, GasPerUnit: 40);
    public static readonly CostProfile Firefighter = new(SmokeLinear: 0.5, SmokeQuadratic: 6, HeatPerUnit: 6, GasPerUnit: 12);

    public static CostProfile For(RouteProfile profile) => profile == RouteProfile.Civilian ? Civilian : Firefighter;
}

/// <summary>
/// Cost functions for <see cref="Router.FindPath"/>, derived from the hazards in a <see cref="World"/>.
/// Fire cells are always blocked. A cell with no hazards costs 1.
/// </summary>
public static class CostProfiles
{
    /// <param name="knownOnly">Only count hazards the firefighters have discovered (default: the true world).</param>
    public static Func<int, int, double> For(World world, RouteProfile profile, bool knownOnly = false)
        => For(world, CostProfile.For(profile), knownOnly);

    public static Func<int, int, double> For(World world, CostProfile p, bool knownOnly = false)
    {
        double Level(HazardType t, int cx, int cy)
            => knownOnly && !world.IsDiscovered(t, cx, cy) ? 0 : world.GetIntensity(t, cx, cy);

        return (cx, cy) =>
        {
            if (Level(HazardType.Fire, cx, cy) > 0) return double.PositiveInfinity;

            var smoke = Level(HazardType.Smoke, cx, cy);
            var heat = Level(HazardType.Heat, cx, cy);
            var gas = Level(HazardType.Gas, cx, cy);

            return 1.0
                   + smoke * p.SmokeLinear + smoke * smoke * p.SmokeQuadratic // light smoke is cheap, heavy smoke is not
                   + heat * p.HeatPerUnit
                   + gas * p.GasPerUnit;
        };
    }
}
