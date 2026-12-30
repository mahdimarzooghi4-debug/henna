using System.IO.Compression;
using System.Text;
using Hana.Api;
using Hana.Infrastructure.Organization;
using Microsoft.AspNetCore.Http;

namespace Hana.Infrastructure.Tests;

public sealed class OrganizationImportFoundationTests
{
    private static Task<OrganizationRecipientImportParseResult> Parse(byte[] bytes, string name)
    {
        var stream = new MemoryStream(bytes);
        var file = new FormFile(stream, 0, bytes.Length, "file", name);
        return ParseAndDispose(file, stream);
    }

    private static async Task<OrganizationRecipientImportParseResult> ParseAndDispose(
        FormFile file, MemoryStream stream)
    {
        using (stream)
            return await OrganizationRecipientImportParser.ParseAsync(file, CancellationToken.None);
    }

    private static Task<OrganizationRecipientImportParseResult> Csv(string value) =>
        Parse(Encoding.UTF8.GetBytes(value), "people.csv");

    [Fact]
    public async Task CsvPreservesTextAndQuotedValues()
    {
        var result = await Csv("نام,شناسه,شماره همراه\r\n\"فرد, اول\",000123,09120000000\r\n");
        Assert.Empty(result.Errors);
        var row = Assert.Single(result.Rows);
        Assert.Equal("فرد, اول", row.DisplayName.Value);
        Assert.Equal("000123", row.ExternalReference.Value);
        Assert.Equal("09120000000", row.Phone.Value);
    }

    [Theory]
    [InlineData("displayName,externalReference,phone\n\"bad,001,", "CSV_FORMAT")]
    [InlineData("displayName,externalReference,phone,extra\nA,001,,secret", "UNKNOWN_COLUMN")]
    [InlineData("displayName,externalReference,phone\nA,001,,secret", "UNMAPPED_COLUMN_DATA")]
    [InlineData("displayName,externalReference\nA,001", "MISSING_COLUMN")]
    public async Task InvalidCsvReturnsNoRows(string csv, string code)
    {
        var result = await Csv(csv);
        Assert.Empty(result.Rows);
        Assert.Contains(result.Errors, e => e.Code == code);
    }

    [Fact]
    public async Task LimitsAndInvalidEncodingFailClosed()
    {
        var csv = "displayName,externalReference,phone\n" +
            string.Join("\n", Enumerable.Range(1, 501).Select(i => $"A,{i},"));
        var result = await Csv(csv);
        Assert.Empty(result.Rows);
        Assert.Contains(result.Errors, e => e.Code == "ROW_LIMIT");
        var tooLarge = await Parse(new byte[2 * 1024 * 1024 + 1], "people.csv");
        Assert.Contains(tooLarge.Errors, e => e.Code == "FILE_SIZE");
        Assert.Empty(tooLarge.Rows);
        var badUtf8 = await Parse(new byte[] { 0xff, 0xfe, 0xff }, "people.csv");
        Assert.Contains(badUtf8.Errors, e => e.Code == "CSV_ENCODING");
    }

    internal static byte[] RosterXlsxForIntegration()=>Xlsx(
        "<row r=\"2\"><c r=\"A2\" t=\"inlineStr\"><is><t>CI Employee One</t></is></c><c r=\"B2\" t=\"inlineStr\"><is><t>0001</t></is></c><c r=\"C2\" t=\"inlineStr\"><is><t>09129999124</t></is></c></row>"+
        "<row r=\"3\"><c r=\"A3\" t=\"inlineStr\"><is><t>CI Employee Two</t></is></c><c r=\"B3\" t=\"inlineStr\"><is><t>0002</t></is></c><c r=\"C3\" t=\"inlineStr\"><is><t>09129999125</t></is></c></row>");

    private static byte[] Xlsx(string data, bool duplicateEntry = false,
        string? relationships = null, int expandedPadding = 0)
    {
        using var buffer = new MemoryStream();
        using (var zip = new ZipArchive(buffer, ZipArchiveMode.Create, true))
        {
            void Write(string path, string xml)
            {
                using var writer = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false));
                writer.Write(xml);
            }
            Write("xl/workbook.xml",
                "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"People\" r:id=\"rId1\"/></sheets></workbook>");
            Write("xl/_rels/workbook.xml.rels",
                relationships ?? "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>");
            var sheet = "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>" +
                "<row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>displayName</t></is></c><c r=\"B1\" t=\"inlineStr\"><is><t>externalReference</t></is></c><c r=\"C1\" t=\"inlineStr\"><is><t>phone</t></is></c></row>" +
                data + "</sheetData></worksheet>";
            Write("xl/worksheets/sheet1.xml", sheet);
            if (duplicateEntry)
                Write("xl/worksheets/sheet1.xml", sheet);
            if (expandedPadding > 0)
                Write("padding.txt", new string('a', expandedPadding));
        }
        return buffer.ToArray();
    }

    private const string ValidRow =
        "<row r=\"2\"><c r=\"A2\" t=\"inlineStr\"><is><t>Person</t></is></c><c r=\"B2\" t=\"inlineStr\"><is><t>0001</t></is></c></row>";

    [Fact]
    public async Task XlsxTextPreservesLeadingZeros()
    {
        var result = await Parse(Xlsx(ValidRow), "people.xlsx");
        Assert.Empty(result.Errors);
        Assert.Equal("0001", Assert.Single(result.Rows).ExternalReference.Value);
    }

    [Theory]
    [InlineData("<row r=\"3\"><c r=\"D3\"><f>1+1</f></c></row>", "FORMULA_NOT_ALLOWED")]
    [InlineData("<row r=\"2\"><c r=\"A2\" t=\"inlineStr\"><is><t>Other</t></is></c></row>", "XLSX_STRUCTURE")]
    [InlineData("<row r=\"3\"><c r=\"A3\" t=\"inlineStr\"><is><t>Other</t></is></c><c r=\"B3\"><v>123</v></c></row>", "TEXT_REQUIRED")]
    [InlineData("<row r=\"3\"><c r=\"A3\"/><c r=\"A3\"/></row>", "XLSX_CELL_REFERENCE")]
    public async Task XlsxMalformedRowsRejectWholeBatch(string row, string code)
    {
        var result = await Parse(Xlsx(ValidRow + row), "people.xlsx");
        Assert.Empty(result.Rows);
        Assert.Contains(result.Errors, e => e.Code == code);
    }

    [Fact]
    public async Task DuplicateZipEntryIsRejected()
    {
        var result = await Parse(Xlsx(ValidRow, true), "people.xlsx");
        Assert.Empty(result.Rows);
        Assert.Contains(result.Errors, e => e.Code == "XLSX_STRUCTURE");
    }

    [Theory]
    [InlineData("<row r=\"3\"><c r=\"A2\"/></row>", "XLSX_CELL_REFERENCE")]
    [InlineData("<row r=\"3\"><c r=\"A3junk\"/></row>", "XLSX_CELL_REFERENCE")]
    [InlineData("<row r=\"3\"><c r=\"A\"/></row>", "XLSX_CELL_REFERENCE")]
    [InlineData("<row r=\"0\"><c r=\"A0\"/></row>", "XLSX_STRUCTURE")]
    [InlineData("<row r=\"1048577\"><c r=\"A1048577\"/></row>", "XLSX_STRUCTURE")]
    public async Task MalformedCoordinatesAreRejected(string row, string code)
    {
        var result = await Parse(Xlsx(ValidRow + row), "people.xlsx");
        Assert.Empty(result.Rows);
        Assert.Contains(result.Errors, e => e.Code == code);
    }

    [Theory]
    [InlineData("worksheets/sheet1.xml", "External")]
    [InlineData("../xl/worksheets/sheet1.xml", "Internal")]
    [InlineData("https://example.invalid/file.xml", "Internal")]
    [InlineData("worksheets/%2e%2e/sheet1.xml", "Internal")]
    public async Task UnsafeWorksheetRelationshipsAreRejected(string target, string mode)
    {
        var relationships = "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
            $"<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"{target}\" TargetMode=\"{mode}\"/></Relationships>";
        var result = await Parse(Xlsx(ValidRow, relationships: relationships), "people.xlsx");
        Assert.Empty(result.Rows);
        Assert.Contains(result.Errors, e => e.Code == "XLSX_SHEET");
    }

    [Fact]
    public async Task ExpandedArchiveAndWorksheetRowLimitsRejectWholeFile()
    {
        var expanded = await Parse(Xlsx(ValidRow, expandedPadding: 8 * 1024 * 1024), "people.xlsx");
        Assert.Empty(expanded.Rows);
        Assert.Contains(expanded.Errors, e => e.Code == "XLSX_EXPANDED_SIZE");

        var data = string.Concat(Enumerable.Range(2, 501).Select(i =>
            $"<row r=\"{i}\"><c r=\"A{i}\" t=\"inlineStr\"><is><t>Person</t></is></c><c r=\"B{i}\" t=\"inlineStr\"><is><t>{i}</t></is></c></row>"));
        var tooMany = await Parse(Xlsx(data), "people.xlsx");
        Assert.Empty(tooMany.Rows);
        Assert.Contains(tooMany.Errors, e => e.Code == "ROW_LIMIT");
    }

    [Fact]
    public void FingerprintsAreScopedDeterministicAndDomainSeparated()
    {
        var key = Enumerable.Repeat((byte)42, 32).ToArray();
        var crypto = new OrganizationRecipientCryptography(key);
        var org = Guid.NewGuid();
        var program = Guid.NewGuid();
        var reference = crypto.ReferenceFingerprint(org, program, "0001");
        Assert.Equal(64, reference.Length);
        Assert.Equal(reference, crypto.ReferenceFingerprint(org, program, "0001"));
        Assert.NotEqual(reference, crypto.ReferenceFingerprint(Guid.NewGuid(), program, "0001"));
        Assert.NotEqual(reference, crypto.ReferenceFingerprint(org, Guid.NewGuid(), "0001"));
        var first = crypto.CreationFingerprint(org, program, "Person", "0001", null);
        var second = crypto.CreationFingerprint(org, program, "Other", "0002", null);
        Assert.NotEqual(first, reference);
        Assert.NotEqual(first, second);
        var batch = crypto.ImportFingerprint(org, program, new[] { (1, first), (2, second) });
        Assert.Equal(batch, crypto.ImportFingerprint(org, program, new[] { (2, second), (1, first) }));
        Assert.NotEqual(batch, crypto.ImportFingerprint(org, program, new[] { (1, second), (2, first) }));
        Assert.Throws<ArgumentException>(() => crypto.CreationFingerprint(org, program, "A\0B", "0001", null));
        Assert.Throws<ArgumentException>(() => crypto.ImportFingerprint(org, program, new[] { (1, first), (1, second) }));
        Assert.Throws<ArgumentException>(() => crypto.ImportFingerprint(org, program, new[] { (1, "invalid") }));
        Assert.Throws<ArgumentException>(() => new OrganizationRecipientCryptography(new byte[31]));
    }
}
