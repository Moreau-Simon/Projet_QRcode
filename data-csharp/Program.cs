using DataService;
using Npgsql;
using StackExchange.Redis;

var builder = WebApplication.CreateBuilder(args);

// Toute la configuration vient des variables d'environnement (docker-compose / .env).
// Aucun mot de passe par défaut n'est codé en dur.

// 1. PostgreSQL : pool de connexions avec l'utilisateur applicatif dédié (non superutilisateur)
builder.Services.AddSingleton(sp =>
{
    var cfg = sp.GetRequiredService<IConfiguration>();
    var csb = new NpgsqlConnectionStringBuilder
    {
        Host = cfg["PSQL_HOST"] ?? "psql",
        Port = int.Parse(cfg["PSQL_PORT"] ?? "5432"),
        Database = Required(cfg, "POSTGRES_DB"),
        Username = Required(cfg, "APP_DB_USER"),
        Password = Required(cfg, "APP_DB_PASSWORD"),
        Timeout = 5,
        CommandTimeout = 10
    };
    return NpgsqlDataSource.Create(csb.ConnectionString);
});

// 2. Redis : connexion paresseuse, ne bloque pas le démarrage si Redis est lent
builder.Services.AddSingleton<IConnectionMultiplexer>(sp =>
{
    var cfg = sp.GetRequiredService<IConfiguration>();
    var options = ConfigurationOptions.Parse($"{cfg["REDIS_HOST"] ?? "redis"}:{cfg["REDIS_PORT"] ?? "6379"}");
    options.AbortOnConnectFail = false;
    options.ConnectTimeout = 2000;
    options.SyncTimeout = 2000;
    options.AsyncTimeout = 2000;
    return ConnectionMultiplexer.Connect(options);
});

// 3. Services métier
builder.Services.AddSingleton<IScanStore, PostgresScanStore>();
builder.Services.AddSingleton<IScanCache>(sp =>
{
    var ttl = int.TryParse(sp.GetRequiredService<IConfiguration>()["CACHE_TTL_SECONDS"], out var s) && s > 0 ? s : 3600;
    return new RedisScanCache(
        sp.GetRequiredService<IConnectionMultiplexer>(),
        TimeSpan.FromSeconds(ttl),
        sp.GetRequiredService<ILogger<RedisScanCache>>());
});
builder.Services.AddSingleton<ScanService>();

// 4. Swagger / OpenAPI (jalon J2) : http://data-csharp:5000/swagger (réseau interne)
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new Microsoft.OpenApi.Models.OpenApiInfo
    {
        Title = "DataService API",
        Version = "v1",
        Description = "Data Access C# : suivi des scans QR / codes-barres (PostgreSQL + cache Redis)"
    });
});

var app = builder.Build();

app.UseSwagger();
app.UseSwaggerUI(c =>
{
    c.SwaggerEndpoint("/swagger/v1/swagger.json", "DataService API v1");
    c.RoutePrefix = "swagger";
});

app.MapScanEndpoints();

// Échec immédiat et explicite si la configuration de la base est incomplète
if (!app.Environment.IsEnvironment("Testing"))
{
    app.Services.GetRequiredService<NpgsqlDataSource>();
}

// Port d'écoute fixé par ASPNETCORE_HTTP_PORTS (Dockerfile : 5000)
app.Run();

static string Required(IConfiguration cfg, string key) =>
    cfg[key] is { Length: > 0 } value
        ? value
        : throw new InvalidOperationException($"Variable d'environnement obligatoire manquante : {key}");

public partial class Program { }
