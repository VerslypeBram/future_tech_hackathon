using FireDrone.Backend.Config;
using FireDrone.Backend.Endpoints;
using FireDrone.Backend.Hubs;
using FireDrone.Backend.Interfaces;
using FireDrone.Backend.Repositories;
using FireDrone.Backend.Services;
using FireDrone.Backend.Workers;

var builder = WebApplication.CreateBuilder(args);

// Kestrel: reachable from tablet / drone layer on the LAN
builder.WebHost.UseUrls("http://0.0.0.0:5000");

builder.Services.Configure<SimulationOptions>(builder.Configuration.GetSection("Simulation"));

// Repositories (in-memory state = single source of truth)
builder.Services.AddSingleton<IBuildingRepository, BuildingRepository>();

// Services (domain logic)
builder.Services.AddSingleton<IRoutingService, RoutingService>();

// Background loop (sim tick -> SignalR broadcast)
builder.Services.AddHostedService<SimulationWorker>();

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
}

// Endpoints (Minimal API)
app.MapGet("/", () => "FireDrone backend running");
app.MapBuildingEndpoints();
app.MapHub<SimulationHub>("/hubs/simulation");

app.Run();
