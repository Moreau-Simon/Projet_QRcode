using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DataService;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace data_csharp.Tests;

/// <summary>Tests du contrat HTTP du Data Access, avec base et cache simulés.</summary>
public class ScanEndpointsTests : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly FakeStore _store = new();
    private readonly FakeCache _cache = new();
    private readonly HttpClient _client;

    public ScanEndpointsTests(WebApplicationFactory<Program> factory)
    {
        _client = factory.WithWebHostBuilder(b =>
        {
            b.UseEnvironment("Testing");
            b.ConfigureServices(services =>
            {
                services.RemoveAll<IScanStore>();
                services.RemoveAll<IScanCache>();
                services.AddSingleton<IScanStore>(_store);
                services.AddSingleton<IScanCache>(_cache);
            });
        }).CreateClient();
    }

    private static async Task<JsonElement> Json(HttpResponseMessage r) =>
        (await r.Content.ReadFromJsonAsync<JsonElement>());

    [Fact]
    public async Task Health_Repond200()
    {
        var r = await _client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    [Fact]
    public async Task Post_ScanValide_Renvoie200AvecCompteurEtDate()
    {
        var r = await _client.PostAsJsonAsync("/api/scans", new { valeur = "67430", symbologie = "CODE-39" });

        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var body = await Json(r);
        Assert.Equal("success", body.GetProperty("status").GetString());
        var data = body.GetProperty("data");
        Assert.Equal("67430", data.GetProperty("valeur").GetString());
        Assert.Equal(1, data.GetProperty("scan_count").GetInt32());
        Assert.True(data.TryGetProperty("last_scan", out _));
    }

    [Fact]
    public async Task Post_ValeurVide_Renvoie400()
    {
        var r = await _client.PostAsJsonAsync("/api/scans", new { valeur = "  " });

        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("PARAMETRE_INVALIDE", (await Json(r)).GetProperty("error_code").GetString());
    }

    [Fact]
    public async Task Post_BaseIndisponible_Renvoie503()
    {
        _store.Down = true;
        var r = await _client.PostAsJsonAsync("/api/scans", new { valeur = "67430" });

        Assert.Equal(HttpStatusCode.ServiceUnavailable, r.StatusCode);
        Assert.Equal("SERVICE_INDISPONIBLE", (await Json(r)).GetProperty("error_code").GetString());
    }

    [Fact]
    public async Task Get_SansParametre_Renvoie400()
    {
        var r = await _client.GetAsync("/api/scans");
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
    }

    [Fact]
    public async Task Get_ValeurInconnue_Renvoie404()
    {
        var r = await _client.GetAsync("/api/scans?valeur=jamais-vu");

        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        Assert.Equal("VALEUR_INCONNUE", (await Json(r)).GetProperty("error_code").GetString());
    }

    [Fact]
    public async Task Get_ApresEnregistrement_RenvoieLeSuiviDepuisLeCache()
    {
        await _client.PostAsJsonAsync("/api/scans", new { valeur = "https://u-picardie.fr/a b", symbologie = "QR" });
        await _client.PostAsJsonAsync("/api/scans", new { valeur = "https://u-picardie.fr/a b", symbologie = "QR" });

        var r = await _client.GetAsync("/api/scans?valeur=" + Uri.EscapeDataString("https://u-picardie.fr/a b"));

        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var body = await Json(r);
        Assert.Equal("cache", body.GetProperty("source").GetString());
        Assert.Equal(2, body.GetProperty("data").GetProperty("scan_count").GetInt32());
    }
}
