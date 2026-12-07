using Ignis.Backend.Config;
using Ignis.Backend.Endpoints;
using Ignis.Backend.Hubs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Repositories;
using Ignis.Backend.Services;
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
builder.Services.AddSingleton<ICommandService, CommandService>();

// Background loop (10 Hz sim tick -> SignalR "State" broadcast)
builder.Services.AddHostedService<SimulationWorker>();

// `dotnet run -- --mock`: one fake drone flying a loop so viewer/app can connect immediately
if (args.Contains("--mock"))
{
    builder.Services.AddHostedService<MockDroneWorker>();
}

builder.Services.AddSignalR();

// CORS: wide open for dev (SignalR needs AllowCredentials, so no AllowAnyOrigin)
builder.Services.AddCors(o => o.AddPolicy("DevOpen", p => p
    .SetIsOriginAllowed(_ => true)
    .AllowAnyHeader()
    .AllowAnyMethod()
    .AllowCredentials()));

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.UseCors("DevOpen");
    app.UseStaticFiles(); // wwwroot/hub-test.html
}

// Endpoints (Minimal API)
app.MapGet("/", () => "Ignis backend running");
app.MapBuildingEndpoints();
app.MapHub<SimulationHub>("/hub");

app.Run();
