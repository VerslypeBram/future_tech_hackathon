using FireDrone.Backend.Config;
using FireDrone.Backend.Hubs;
using FireDrone.Backend.Interfaces;
using FireDrone.Backend.Repositories;
using FireDrone.Backend.Services;
using FireDrone.Backend.Workers;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<SimulationOptions>(builder.Configuration.GetSection("Simulation"));

// Repositories (in-memory state = single source of truth)
builder.Services.AddSingleton<IBuildingRepository, BuildingRepository>();

// Services (domain logic)
builder.Services.AddSingleton<IRoutingService, RoutingService>();

// Background loop (sim tick -> SignalR broadcast)
builder.Services.AddHostedService<SimulationWorker>();

builder.Services.AddControllers();
builder.Services.AddSignalR();
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .SetIsOriginAllowed(_ => true)
    .AllowAnyHeader()
    .AllowAnyMethod()
    .AllowCredentials()));

var app = builder.Build();

app.UseCors();
app.MapControllers();
app.MapHub<SimulationHub>("/hubs/simulation");

app.Run();
