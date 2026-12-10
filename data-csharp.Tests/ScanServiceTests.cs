using DataService;
using Microsoft.Extensions.Logging.Abstractions;

namespace data_csharp.Tests;

public class ScanServiceTests
{
    private readonly FakeStore _store = new();
    private readonly FakeCache _cache = new();
    private ScanService CreateService() => new(_store, _cache, NullLogger<ScanService>.Instance);

    [Fact]
    public async Task Record_NouvelleValeur_CompteurAUn()
    {
        var record = await CreateService().RecordAsync(new ScanRequest { Valeur = "3017620422003", Symbologie = "EAN-13" });

        Assert.Equal(1, record.ScanCount);
        Assert.Equal("EAN-13", record.Symbologie);
    }

    [Fact]
    public async Task Record_ValeurDejaSuivie_IncrementeLeCompteur()
    {
        var service = CreateService();
        await service.RecordAsync(new ScanRequest { Valeur = "67430" });
        var record = await service.RecordAsync(new ScanRequest { Valeur = "67430" });

        Assert.Equal(2, record.ScanCount);
    }

    [Fact]
    public async Task Record_MetAJourLeCache_WriteThrough()
    {
        var service = CreateService();
        await service.RecordAsync(new ScanRequest { Valeur = "67430" });
        await service.RecordAsync(new ScanRequest { Valeur = "67430" });

        Assert.Equal(2, _cache.Entries["67430"].ScanCount);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public async Task Record_ValeurVide_Refusee(string? valeur)
    {
        await Assert.ThrowsAsync<ScanValidationException>(
            () => CreateService().RecordAsync(new ScanRequest { Valeur = valeur! }));
        Assert.Empty(_store.Rows);
    }

    [Fact]
    public async Task Record_RequeteNulle_Refusee()
    {
        await Assert.ThrowsAsync<ScanValidationException>(() => CreateService().RecordAsync(null));
    }

    [Fact]
    public async Task Record_ValeurTropLongue_Refusee()
    {
        var longue = new string('A', ScanService.MaxValueLength + 1);
        await Assert.ThrowsAsync<ScanValidationException>(
            () => CreateService().RecordAsync(new ScanRequest { Valeur = longue }));
    }

    [Fact]
    public async Task Record_BaseIndisponible_LeveStoreUnavailable()
    {
        _store.Down = true;
        await Assert.ThrowsAsync<StoreUnavailableException>(
            () => CreateService().RecordAsync(new ScanRequest { Valeur = "67430" }));
    }

    [Fact]
    public async Task Record_CacheIndisponible_EnregistreQuandMeme()
    {
        _cache.Down = true;
        var record = await CreateService().RecordAsync(new ScanRequest { Valeur = "67430" });

        Assert.Equal(1, record.ScanCount);
        Assert.True(_store.Rows.ContainsKey("67430"));
    }

    [Fact]
    public async Task Find_PresentDansLeCache_NeSollicitePasLaBase()
    {
        var now = DateTime.UtcNow;
        _cache.Entries["67430"] = new ScanRecord("67430", "CODE-39", 4, now, now);

        var result = await CreateService().FindAsync("67430");

        Assert.NotNull(result);
        Assert.Equal(ScanSource.Cache, result!.Source);
        Assert.Equal(4, result.Record.ScanCount);
        Assert.Equal(0, _store.FindCalls);
    }

    [Fact]
    public async Task Find_AbsentDuCache_LitLaBaseEtRemplitLeCache()
    {
        var now = DateTime.UtcNow;
        _store.Rows["67430"] = new ScanRecord("67430", "CODE-39", 3, now, now);

        var result = await CreateService().FindAsync("67430");

        Assert.Equal(ScanSource.Postgres, result!.Source);
        Assert.Equal(3, result.Record.ScanCount);
        Assert.True(_cache.Entries.ContainsKey("67430"));
    }

    [Fact]
    public async Task Find_ValeurInconnue_RenvoieNull()
    {
        Assert.Null(await CreateService().FindAsync("jamais-vu"));
    }

    [Fact]
    public async Task Find_CacheIndisponible_RepliSurLaBase()
    {
        var now = DateTime.UtcNow;
        _store.Rows["67430"] = new ScanRecord("67430", "CODE-39", 3, now, now);
        _cache.Down = true;

        var result = await CreateService().FindAsync("67430");

        Assert.Equal(ScanSource.Postgres, result!.Source);
    }

    [Theory]
    [InlineData(null, "INCONNUE")]
    [InlineData("  ", "INCONNUE")]
    [InlineData(" ean-13 ", "EAN-13")]
    [InlineData("QR", "QR")]
    public void NormalizeSymbology_Cas(string? input, string expected)
    {
        Assert.Equal(expected, ScanService.NormalizeSymbology(input));
    }

    [Fact]
    public void CacheKey_DeterministeEtDeTailleFixe()
    {
        var url = "https://www.u-picardie.fr/formation/?id=42 avec espaces";

        Assert.Equal(CacheKeys.ForValue(url), CacheKeys.ForValue(url));
        Assert.StartsWith("scan:", CacheKeys.ForValue(url));
        Assert.Equal(5 + 64, CacheKeys.ForValue(url).Length);
        Assert.Equal(CacheKeys.ForValue("a").Length, CacheKeys.ForValue(new string('x', 3000)).Length);
        Assert.NotEqual(CacheKeys.ForValue("67430"), CacheKeys.ForValue("67431"));
    }
}
