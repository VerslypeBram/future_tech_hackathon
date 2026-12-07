using Ignis.Backend.Interfaces;
using Ignis.Backend.Simulation;

namespace Ignis.Backend.Endpoints;

public static class BuildingEndpoints
{
    public static IEndpointRouteBuilder MapBuildingEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/building");

        group.MapGet("/", (IBuildingRepository buildings) => Results.Ok(buildings.Get()));

        // the map the drones explored themselves (issue #69); 404 until exploration has started
        group.MapGet("/explored", (ScenarioRunner runner) =>
            runner.ExploredMap is { } explored ? Results.Ok(explored) : Results.NotFound());

        return app;
    }
}
