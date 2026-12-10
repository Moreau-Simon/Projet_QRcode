namespace DataService;

/// <summary>
/// Contrat HTTP du Data Access (interne, joignable uniquement depuis backend-net).
///
///   POST /api/scans            { "valeur", "symbologie" }  -> 200 suivi à jour | 400 | 503
///   GET  /api/scans?valeur=... -> 200 suivi | 400 | 404 VALEUR_INCONNUE | 503
///   GET  /health               -> 200
///
/// La valeur est passée en paramètre de requête (et non dans le chemin) car un QR code
/// peut contenir des "/", des "?" ou des espaces (URL, texte libre).
/// </summary>
public static class ScanEndpoints
{
    public static void MapScanEndpoints(this WebApplication app)
    {
        app.MapGet("/health", () => Results.Ok(new { status = "ok" }))
            .WithName("Health")
            .WithSummary("Sonde de vie utilisée par le healthcheck Docker.");

        app.MapPost("/api/scans", async (ScanRequest? request, ScanService service, CancellationToken ct) =>
                await Handle(async () =>
                {
                    var record = await service.RecordAsync(request, ct);
                    return Results.Ok(new { status = "success", source = "postgres", data = record });
                }))
            .WithName("RecordScan")
            .WithSummary("Enregistre un scan réussi (compteur + date) dans PostgreSQL et met à jour le cache.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status503ServiceUnavailable);

        app.MapGet("/api/scans", async (string? valeur, ScanService service, CancellationToken ct) =>
                await Handle(async () =>
                {
                    var result = await service.FindAsync(valeur, ct);
                    if (result is null)
                    {
                        return Error(StatusCodes.Status404NotFound, "VALEUR_INCONNUE", "Valeur jamais scannée.");
                    }
                    var source = result.Source == ScanSource.Cache ? "cache" : "postgres";
                    return Results.Ok(new { status = "success", source, data = result.Record });
                }))
            .WithName("FindScan")
            .WithSummary("Consulte le compteur et la date du dernier scan d'une valeur (cache Redis puis PostgreSQL).")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status503ServiceUnavailable);
    }

    private static async Task<IResult> Handle(Func<Task<IResult>> action)
    {
        try
        {
            return await action();
        }
        catch (ScanValidationException ex)
        {
            return Error(StatusCodes.Status400BadRequest, "PARAMETRE_INVALIDE", ex.Message);
        }
        catch (StoreUnavailableException ex)
        {
            return Error(StatusCodes.Status503ServiceUnavailable, "SERVICE_INDISPONIBLE", ex.Message);
        }
    }

    private static IResult Error(int status, string code, string message) =>
        Results.Json(new { status = "error", error_code = code, message }, statusCode: status);
}
