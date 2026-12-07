using Ignis.Backend.Config;
using Ignis.Backend.Drones;
using Ignis.Backend.Endpoints;
using Ignis.Backend.Hubs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Repositories;
using Ignis.Backend.Services;
using Ignis.Backend.Simulation;
using Ignis.Backend.Workers;

var builder = WebApplication.CreateBuilder(args);

// Kestrel: reachable from tablet / drone layer on the LAN
builder.WebHost.UseUrls("http://0.0.0.0:5000");

builder.Services.Configure<SimulationOptions>(builder.Configuration.GetSection("Simulation"));

// Repositories (in-memory state = single source of truth)
builder.Services.AddSingleton<IBuildingRepository, BuildingRepository>();
builder.Services.AddSingleton<ISimulationStateRepository, SimulationStateRepository>();

// Services (domain logic)
builder.Services.AddSingleton<IRoutingService, RoutingService>();
builder.Services.AddSingleton<ScenarioRunner>(sp =>
    new ScenarioRunner(sp.GetRequiredService<IBuildingRepository>().Get(), sp.GetRequiredService<IDroneControl>(),
        explore: !string.Equals(sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SimulationOptions>>().Value.MappingMode, "lanes", StringComparison.OrdinalIgnoreCase)));
// the other floors (shared/floors/*.json), each with its own simulated drones
builder.Services.AddSingleton<FloorScanService>(sp =>
{
    var sim = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SimulationOptions>>().Value;
    var ground = sp.GetRequiredService<IBuildingRepository>().Get();
    if (!sim.SimulateOtherFloors) return new FloorScanService(ground, Array.Empty<(int, Ignis.Backend.DTOs.MapDto)>()); // ground floor only
    var mapFile = Path.GetFullPath(Path.Combine(sp.GetRequiredService<IWebHostEnvironment>().ContentRootPath, sim.MapFile));
    return FloorScanService.Load(mapFile, sp.GetRequiredService<IBuildingRepository>().Get(), sp.GetRequiredService<ILogger<FloorScanService>>());
});
// database (SQLite): the approved map survives a restart
builder.Services.AddSingleton<Ignis.Backend.Data.MapStore>(sp => new Ignis.Backend.Data.MapStore(
    Path.GetFullPath(Path.Combine(sp.GetRequiredService<IWebHostEnvironment>().ContentRootPath,
        sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SimulationOptions>>().Value.DatabaseFile)),
    sp.GetRequiredService<ILogger<Ignis.Backend.Data.MapStore>>()));
builder.Services.AddSingleton<CommandService>();
builder.Services.AddSingleton<ICommandService>(sp => sp.GetRequiredService<CommandService>());

// Drone channel (/drones WebSocket, registry, control)
builder.Services.AddSingleton<IDroneRegistry, DroneRegistry>();
builder.Services.AddSingleton<DroneConnectionManager>();
builder.Services.AddSingleton<IHeartbeatTarget>(sp => sp.GetRequiredService<DroneConnectionManager>());
builder.Services.AddSingleton<DroneSocketHandler>();
builder.Services.AddSingleton<WebSocketDroneControl>();
builder.Services.AddSingleton<IDroneControl, CompositeDroneControl>();
builder.Services.AddHostedService<HeartbeatWorker>();
builder.Services.AddHostedService<DroneLinkWorker>();

// Background loop (10 Hz sim tick -> SignalR "State" broadcast)
builder.Services.AddHostedService<SimulationWorker>();

// `dotnet run -- --mock`: one fake drone flying a loop so viewer/app can connect immediately
if (args.Contains("--mock"))
{
    // In-process fake drones (cf1..cf3, one per dock) that obey IDroneControl, no Python needed.
    // The full scenario (mapping -> alarm -> escort) runs on them. (MockDroneWorker, the old cf1 loop, is no longer used.)
    builder.Services.AddSingleton<MockDroneControl>();
    builder.Services.AddHostedService(sp => sp.GetRequiredService<MockDroneControl>());
    builder.Services.AddSingleton<IHeartbeatTarget>(sp => sp.GetRequiredService<MockDroneControl>());
}

builder.Services.AddSignalR();

// CORS: wide open for dev (SignalR needs AllowCredentials, so no AllowAnyOrigin)
builder.Services.AddCors(o => o.AddPolicy("DevOpen", p => p
    .SetIsOriginAllowed(_ => true)
    .AllowAnyHeader()
    .AllowAnyMethod()
    .AllowCredentials()));

var app = builder.Build();

// WebSockets first, so /drones sees the upgrade request before anything else touches it
app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(15) });

if (app.Environment.IsDevelopment())
{
    app.UseCors("DevOpen");
    app.UseStaticFiles(); // wwwroot/hub-test.html
}

// Endpoints (Minimal API)

app.MapGet("/", () => "Ignis backend running");
app.MapBuildingEndpoints();
app.MapHub<SimulationHub>("/hub");
app.MapDroneEndpoints();
if (app.Environment.IsDevelopment()) app.MapDevEndpoints();

// a map approved earlier is still in the database: start ready for an emergency (use "Kaart wissen" to map again)
app.Services.GetRequiredService<CommandService>().RestoreSavedMap();

app.Run();

// Needed for WebApplicationFactory<Program> in the test project
public partial class Program { }
