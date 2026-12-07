using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Endpoints;

public static class DevEndpoints
{
    /// <summary>Dev helpers (Development only). Real mapping coverage arrives with the mapping logic.</summary>
    public static IEndpointRouteBuilder MapDevEndpoints(this IEndpointRouteBuilder app)
    {
        // curl -X POST localhost:5000/dev/phase/complete-mapping
        app.MapPost("/dev/phase/complete-mapping", (ICommandService commands) =>
            commands.CompleteMapping() ? Results.Ok("MAPPING_COMPLETE") : Results.Conflict("not in MAPPING"));
        return app;
    }
}
