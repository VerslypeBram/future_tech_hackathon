using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Endpoints;

public static class BuildingEndpoints
{
    public static IEndpointRouteBuilder MapBuildingEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/building");

        group.MapGet("/", (IBuildingRepository buildings) => Results.Ok(buildings.Get()));

        return app;
    }
}
