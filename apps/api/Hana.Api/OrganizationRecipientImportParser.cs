using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Xml;
using System.Xml.Linq;
using Microsoft.AspNetCore.Http;

[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("Hana.Infrastructure.Tests")]

namespace Hana.Api;

internal sealed record OrganizationRecipientImportCell(
    string Value,
    bool IsText,
    bool HasFormula);

internal sealed record OrganizationRecipientImportRow(
    int RowNumber,
    OrganizationRecipientImportCell DisplayName,
    OrganizationRecipientImportCell ExternalReference,
    OrganizationRecipientImportCell Phone);

internal sealed record OrganizationRecipientImportError(
    int Row,
    string Field,
    string Code,
    string Message);

internal sealed record OrganizationRecipientImportParseResult(
    IReadOnlyList<OrganizationRecipientImportRow> Rows,
    IReadOnlyList<OrganizationRecipientImportError> Errors);

internal static class OrganizationRecipientImportParser
{
    internal const long MaxFileBytes = 2 * 1024 * 1024;
    internal const int MaxRows = 500;
    private const long MaxExpandedXlsxBytes = 8 * 1024 * 1024;
    private const int MaxZipEntries = 128;

    private static readonly UTF8Encoding StrictUtf8 =
        new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    internal static async Task<OrganizationRecipientImportParseResult> ParseAsync(
        IFormFile file,
        CancellationToken cancellationToken)
    => await ParseCoreAsync(file,cancellationToken,MapTabularRows);

    private static async Task<OrganizationRecipientImportParseResult> ParseCoreAsync(IFormFile file,CancellationToken cancellationToken,Func<IReadOnlyList<TabularRow>,OrganizationRecipientImportParseResult> mapper)
    {
        if (file.Length is <= 0 or > MaxFileBytes)
            return FileError(
                "FILE_SIZE",
                "حجم فایل باید بیشتر از صفر و حداکثر ۲ مگابایت باشد.");

        await using var source = file.OpenReadStream();
        using var buffer = new MemoryStream((int)file.Length);
        var chunk = new byte[8192];
        int read;
        while ((read = await source.ReadAsync(chunk.AsMemory(), cancellationToken)) != 0)
        {
            if (buffer.Length + read > MaxFileBytes)
                return FileError("FILE_SIZE", "حجم فایل بیش از حد مجاز است.");
            buffer.Write(chunk, 0, read);
        }
        if (buffer.Length != file.Length)
            return FileError("FILE_SIZE", "اندازه فایل معتبر نیست.");
        var bytes = buffer.ToArray();

        var extension = Path.GetExtension(file.FileName).ToLowerInvariant();
        return extension switch
        {
            ".csv" => ParseCsv(bytes,mapper),
            ".xlsx" => ParseXlsx(bytes,mapper),
            _ => FileError(
                "FILE_TYPE",
                "فقط فایل CSV یا XLSX پذیرفته می‌شود.")
        };
    }

    private static OrganizationRecipientImportParseResult ParseCsv(
        byte[] bytes,Func<IReadOnlyList<TabularRow>,OrganizationRecipientImportParseResult> mapper)
    {
        string text;
        try
        {
            text = StrictUtf8.GetString(bytes);
        }
        catch (DecoderFallbackException)
        {
            return FileError(
                "CSV_ENCODING",
                "فایل CSV باید UTF-8 معتبر باشد.");
        }

        if (text.Length > 0 && text[0] == '\uFEFF')
            text = text[1..];

        var parsed = ParseCsvRecords(text);
        if (parsed.Error is not null)
            return FileError("CSV_FORMAT", parsed.Error);

        return mapper(
            parsed.Records!
                .Select((record, index) => new TabularRow(
                    index + 1,
                    record.Select(value =>
                        new OrganizationRecipientImportCell(
                            value,
                            IsText: true,
                            HasFormula: false))
                        .ToArray()))
                .ToArray());
    }

    private static (
        IReadOnlyList<IReadOnlyList<string>>? Records,
        string? Error)
        ParseCsvRecords(string text)
    {
        var records = new List<IReadOnlyList<string>>();
        var row = new List<string>();
        var field = new StringBuilder();
        var quoted = false;
        var afterQuote = false;

        void FinishField()
        {
            row.Add(field.ToString());
            field.Clear();
            afterQuote = false;
        }

        void FinishRow()
        {
            FinishField();
            records.Add(row.ToArray());
            row.Clear();
        }

        for (var i = 0; i < text.Length; i++)
        {
            var ch = text[i];

            if (quoted)
            {
                if (ch == '"')
                {
                    if (i + 1 < text.Length && text[i + 1] == '"')
                    {
                        field.Append('"');
                        i++;
                    }
                    else
                    {
                        quoted = false;
                        afterQuote = true;
                    }
                }
                else
                {
                    field.Append(ch);
                }

                continue;
            }

            if (afterQuote)
            {
                if (ch == ',')
                {
                    FinishField();
                    continue;
                }

                if (ch == '\r' || ch == '\n')
                {
                    if (ch == '\r' &&
                        i + 1 < text.Length &&
                        text[i + 1] == '\n')
                        i++;
                    FinishRow();
                    continue;
                }

                if (char.IsWhiteSpace(ch))
                    continue;

                return (null,
                    "بعد از بسته‌شدن مقدار نقل‌قول‌شده فقط جداکننده یا پایان ردیف مجاز است.");
            }

            if (ch == '"' && field.Length == 0)
            {
                quoted = true;
                continue;
            }

            if (ch == ',')
            {
                FinishField();
                continue;
            }

            if (ch == '\r' || ch == '\n')
            {
                if (ch == '\r' &&
                    i + 1 < text.Length &&
                    text[i + 1] == '\n')
                    i++;
                FinishRow();
                continue;
            }

            field.Append(ch);
        }

        if (quoted)
            return (null, "نقل‌قول CSV بسته نشده است.");

        if (row.Count > 0 || field.Length > 0 || afterQuote)
            FinishRow();

        return (records, null);
    }

    private static OrganizationRecipientImportParseResult ParseXlsx(
        byte[] bytes,Func<IReadOnlyList<TabularRow>,OrganizationRecipientImportParseResult> mapper)
    {
        try
        {
            using var stream = new MemoryStream(bytes, writable: false);
            using var archive = new ZipArchive(
                stream,
                ZipArchiveMode.Read,
                leaveOpen: false);

            if (archive.Entries.Count is 0 or > MaxZipEntries)
                return FileError(
                    "XLSX_STRUCTURE",
                    "ساختار فایل XLSX معتبر نیست.");

            long declaredExpanded = 0;
            foreach (var entry in archive.Entries)
            {
                if (entry.Length < 0 || entry.Length > MaxExpandedXlsxBytes - declaredExpanded)
                    return FileError("XLSX_EXPANDED_SIZE", "حجم بازشده فایل XLSX بیش از حد مجاز است.");
                declaredExpanded += entry.Length;
            }
            // Central-directory metadata is not proof of actual decompressed size.
            long actualExpanded = 0;
            var chunk = new byte[8192];
            foreach (var entry in archive.Entries)
            {
                using var expandedStream = entry.Open();
                long actualEntry = 0;
                int read;
                while ((read = expandedStream.Read(chunk, 0, chunk.Length)) != 0)
                {
                    actualEntry += read;
                    actualExpanded += read;
                    if (actualExpanded > MaxExpandedXlsxBytes)
                        return FileError("XLSX_EXPANDED_SIZE", "حجم بازشده فایل XLSX بیش از حد مجاز است.");
                    if (actualEntry > entry.Length)
                        return FileError("XLSX_STRUCTURE", "اندازه محتوای فایل XLSX معتبر نیست.");
                }
                if (actualEntry != entry.Length)
                    return FileError("XLSX_STRUCTURE", "اندازه محتوای فایل XLSX معتبر نیست.");
            }
            if (archive.Entries.Select(e => e.FullName).Distinct(StringComparer.Ordinal).Count() != archive.Entries.Count)
                return FileError("XLSX_STRUCTURE", "مسیر تکراری در فایل XLSX مجاز نیست.");

            var workbookEntry = archive.GetEntry("xl/workbook.xml");
            var relsEntry =
                archive.GetEntry("xl/_rels/workbook.xml.rels");
            if (workbookEntry is null || relsEntry is null)
                return FileError(
                    "XLSX_STRUCTURE",
                    "ساختار workbook فایل XLSX معتبر نیست.");

            var workbook = LoadXml(workbookEntry);
            var rels = LoadXml(relsEntry);
            XNamespace main =
                "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
            XNamespace relDoc =
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
            XNamespace packageRel =
                "http://schemas.openxmlformats.org/package/2006/relationships";

            var firstSheet = workbook
                .Descendants(main + "sheet")
                .FirstOrDefault();
            var relationId =
                firstSheet?.Attribute(relDoc + "id")?.Value;
            if (string.IsNullOrWhiteSpace(relationId))
                return FileError(
                    "XLSX_SHEET",
                    "worksheet قابل خواندن در فایل پیدا نشد.");

            var relationships = rels.Descendants(packageRel + "Relationship")
                .Where(x => string.Equals(x.Attribute("Id")?.Value, relationId,
                    StringComparison.Ordinal)).ToArray();
            if (relationships.Length != 1 ||
                relationships[0].Attribute("Type")?.Value != relDoc.NamespaceName + "/worksheet" ||
                (relationships[0].Attribute("TargetMode")?.Value is string mode && mode != "Internal"))
                return FileError("XLSX_SHEET", "ارتباط worksheet معتبر نیست.");
            var target = relationships[0].Attribute("Target")?.Value;
            if (string.IsNullOrWhiteSpace(target))
                return FileError(
                    "XLSX_SHEET",
                    "مسیر worksheet فایل معتبر نیست.");

            var worksheetPath = NormalizeWorksheetPath(target);
            if (worksheetPath is null)
                return FileError(
                    "XLSX_SHEET",
                    "مسیر worksheet فایل معتبر نیست.");

            var sheetEntry = archive.GetEntry(worksheetPath);
            if (sheetEntry is null)
                return FileError(
                    "XLSX_SHEET",
                    "worksheet فایل قابل خواندن نیست.");

            var sharedStrings = ReadSharedStrings(archive, main);
            var sheet = LoadXml(sheetEntry);
            var rows = new List<TabularRow>();
            var rowNumbers = new HashSet<int>();

            foreach (var rowElement in sheet.Descendants(main + "row"))
            {
                if (!TryParseRowNumber(rowElement.Attribute("r")?.Value, out var rowNumber) ||
                    !rowNumbers.Add(rowNumber))
                    return FileError("XLSX_STRUCTURE", "شماره ردیف تکراری مجاز نیست.");
                var cells = new Dictionary<int, OrganizationRecipientImportCell>();

                foreach (var cell in rowElement.Elements(main + "c"))
                {
                    var reference = cell.Attribute("r")?.Value;
                    var column = ColumnIndex(reference, rowNumber);
                    if (column < 0)
                        return FileError(
                            "XLSX_CELL_REFERENCE",
                            "نشانی سلول در فایل XLSX معتبر نیست.");
                    if (column > 50)
                        return FileError(
                            "XLSX_COLUMN_LIMIT",
                            "فایل XLSX شامل ستون خارج از محدوده مجاز است.");

                    var hasFormula = cell.Element(main + "f") is not null;
                    var type = cell.Attribute("t")?.Value;
                    var value = ReadXlsxCell(
                        cell,
                        type,
                        sharedStrings,
                        main);
                    if (!cells.TryAdd(column, new OrganizationRecipientImportCell(
                            value,
                            IsText: type is "s" or "inlineStr" or "str",
                            HasFormula: hasFormula)))
                        return FileError("XLSX_CELL_REFERENCE", "سلول تکراری مجاز نیست.");
                }

                if (cells.Count == 0)
                    continue;

                var width = cells.Keys.Max() + 1;
                var values =
                    new OrganizationRecipientImportCell[width];
                for (var i = 0; i < width; i++)
                    values[i] = cells.TryGetValue(i, out var cell)
                        ? cell
                        : new OrganizationRecipientImportCell(
                            string.Empty,
                            IsText: true,
                            HasFormula: false);

                if (values.Any(cell => cell.HasFormula))
                    return FileError("FORMULA_NOT_ALLOWED", "سلول فرمول‌دار در فایل ورودی مجاز نیست.");
                if (values.Any(cell => !string.IsNullOrWhiteSpace(cell.Value)))
                {
                    if (rows.Count >= MaxRows + 1)
                        return FileError("ROW_LIMIT", "حداکثر ۵۰۰ ردیف داده در هر فایل مجاز است.");
                    rows.Add(new TabularRow(rowNumber, values));
                }
            }

            return mapper(rows);
        }
        catch (InvalidDataException)
        {
            return FileError(
                "XLSX_FORMAT",
                "فایل XLSX معتبر نیست.");
        }
        catch (System.Xml.XmlException)
        {
            return FileError(
                "XLSX_XML",
                "ساختار XML فایل XLSX معتبر نیست.");
        }
    }

    private static XDocument LoadXml(ZipArchiveEntry entry)
    {
        using var stream = entry.Open();
        using var reader = XmlReader.Create(
            stream,
            new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null,
                MaxCharactersInDocument = MaxExpandedXlsxBytes
            });
        return XDocument.Load(reader, LoadOptions.None);
    }

    private static IReadOnlyList<string> ReadSharedStrings(
        ZipArchive archive,
        XNamespace main)
    {
        var entry = archive.GetEntry("xl/sharedStrings.xml");
        if (entry is null)
            return Array.Empty<string>();

        var document = LoadXml(entry);
        return document
            .Descendants(main + "si")
            .Select(si => string.Concat(
                si.Descendants(main + "t")
                    .Select(t => t.Value)))
            .ToArray();
    }

    private static string ReadXlsxCell(
        XElement cell,
        string? type,
        IReadOnlyList<string> sharedStrings,
        XNamespace main)
    {
        if (type == "inlineStr")
            return string.Concat(
                cell.Descendants(main + "t").Select(t => t.Value));

        var raw = cell.Element(main + "v")?.Value ?? string.Empty;
        if (type == "s")
        {
            if (!int.TryParse(
                    raw,
                    NumberStyles.None,
                    CultureInfo.InvariantCulture,
                    out var index) ||
                index < 0 ||
                index >= sharedStrings.Count)
                throw new InvalidDataException(
                    "Invalid XLSX shared-string index.");

            return sharedStrings[index];
        }

        return raw;
    }

    private static string? NormalizeWorksheetPath(string target)
    {
        if (target.Contains('\\') || target.Contains(':') || target.Contains('%') ||
            target.Contains('?') || target.Contains('#') || target.StartsWith("//", StringComparison.Ordinal))
            return null;
        var normalized = target.StartsWith("/", StringComparison.Ordinal)
            ? target[1..] : "xl/" + target;
        if (normalized.Split('/').Any(part => part is "" or "." or "..") ||
            !normalized.StartsWith("xl/worksheets/", StringComparison.Ordinal) ||
            !normalized.EndsWith(".xml", StringComparison.Ordinal))
            return null;
        return normalized;
    }

    private static int ColumnIndex(string? reference, int rowNumber)
    {
        if (string.IsNullOrEmpty(reference))
            return -1;
        var letters = 0;
        var column = 0;
        while (letters < reference.Length && reference[letters] is >= 'A' and <= 'Z')
        {
            if (letters == 3)
                return -1;
            column = column * 26 + reference[letters] - 'A' + 1;
            letters++;
        }
        if (letters == 0 || !TryParseRowNumber(reference[letters..], out var cellRow) ||
            cellRow != rowNumber)
            return -1;
        return column - 1;
    }

    private static bool TryParseRowNumber(string? value, out int rowNumber)
    {
        rowNumber = 0;
        return !string.IsNullOrEmpty(value) && value[0] is >= '1' and <= '9' &&
            int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out rowNumber) &&
            rowNumber is >= 1 and <= 1048576;
    }

    private sealed record TabularRow(
        int RowNumber,
        IReadOnlyList<OrganizationRecipientImportCell> Cells);

    private static OrganizationRecipientImportParseResult MapTabularRows(
        IReadOnlyList<TabularRow> input)
    {
        // Reject formulas even in headers, unmapped columns or cells with no cached value.
        var formulaErrors = input.Where(row => row.Cells.Any(cell => cell.HasFormula))
            .Select(row => new OrganizationRecipientImportError(row.RowNumber, "file",
                "FORMULA_NOT_ALLOWED", "سلول فرمول‌دار در فایل ورودی مجاز نیست."))
            .ToArray();
        if (formulaErrors.Length > 0)
            return new(Array.Empty<OrganizationRecipientImportRow>(), formulaErrors);

        var nonEmpty = input
            .Where(row => row.Cells.Any(cell =>
                !string.IsNullOrWhiteSpace(cell.Value)))
            .ToArray();
        if (nonEmpty.Length == 0)
            return FileError(
                "EMPTY_FILE",
                "فایل هیچ ردیف قابل پردازشی ندارد.");

        var header = nonEmpty[0];
        var headerMap = new Dictionary<string, int>(
            StringComparer.Ordinal);
        var errors = new List<OrganizationRecipientImportError>();

        for (var i = 0; i < header.Cells.Count; i++)
        {
            var name = CanonicalHeader(header.Cells[i].Value);
            if (name is null)
            {
                if (!string.IsNullOrWhiteSpace(header.Cells[i].Value))
                    errors.Add(new(
                        header.RowNumber,
                        "file",
                        "UNKNOWN_COLUMN",
                        "فایل شامل ستون ناشناخته است."));
                continue;
            }

            if (!headerMap.TryAdd(name, i))
                errors.Add(new(
                    header.RowNumber,
                    name,
                    "DUPLICATE_COLUMN",
                    "هر ستون فقط یک‌بار مجاز است."));
        }

        var mappedColumns = headerMap.Values.ToHashSet();
        foreach (var row in nonEmpty.Skip(1))
        {
            for (var i = 0; i < row.Cells.Count; i++)
            {
                if (!mappedColumns.Contains(i) &&
                    !string.IsNullOrWhiteSpace(row.Cells[i].Value))
                    errors.Add(new(
                        row.RowNumber,
                        "file",
                        "UNMAPPED_COLUMN_DATA",
                        "داده در ستونی خارج از قالب مجاز وجود دارد."));
            }
        }

        foreach (var required in new[]
        {
            "displayName", "externalReference", "phone"
        })
        {
            if (!headerMap.ContainsKey(required))
                errors.Add(new(
                    header.RowNumber,
                    required,
                    "MISSING_COLUMN",
                    "ستون الزامی در فایل وجود ندارد."));
        }

        if (errors.Count > 0)
            return new(Array.Empty<OrganizationRecipientImportRow>(), errors);

        var rows = new List<OrganizationRecipientImportRow>();
        foreach (var row in nonEmpty.Skip(1))
        {
            if (rows.Count >= MaxRows)
            {
                errors.Add(new(
                    row.RowNumber,
                    "file",
                    "ROW_LIMIT",
                    "حداکثر ۵۰۰ ردیف داده در هر فایل مجاز است."));
                break;
            }

            OrganizationRecipientImportCell Cell(string name)
            {
                var index = headerMap[name];
                return index < row.Cells.Count
                    ? row.Cells[index]
                    : new OrganizationRecipientImportCell(
                        string.Empty,
                        IsText: true,
                        HasFormula: false);
            }

            var displayName = Cell("displayName");
            var reference = Cell("externalReference");
            var phone = Cell("phone");

            foreach (var (field, cell) in new[]
            {
                ("displayName", displayName),
                ("externalReference", reference),
                ("phone", phone)
            })
            {
                if (cell.HasFormula)
                    errors.Add(new(
                        row.RowNumber,
                        field,
                        "FORMULA_NOT_ALLOWED",
                        "سلول فرمول‌دار در فایل ورودی مجاز نیست."));
            }

            if (!displayName.IsText &&
                !string.IsNullOrWhiteSpace(displayName.Value))
                errors.Add(new(
                    row.RowNumber,
                    "displayName",
                    "TEXT_REQUIRED",
                    "نام نمایشی در XLSX باید به‌صورت متن ذخیره شود."));

            if (!reference.IsText &&
                !string.IsNullOrWhiteSpace(reference.Value))
                errors.Add(new(
                    row.RowNumber,
                    "externalReference",
                    "TEXT_REQUIRED",
                    "شناسه موردنیاز در XLSX باید به‌صورت متن ذخیره شود تا صفرهای ابتدایی از بین نرود."));

            if (!phone.IsText &&
                !string.IsNullOrWhiteSpace(phone.Value))
                errors.Add(new(
                    row.RowNumber,
                    "phone",
                    "TEXT_REQUIRED",
                    "شماره همراه در XLSX باید به‌صورت متن ذخیره شود."));

            rows.Add(new(
                row.RowNumber,
                displayName,
                reference,
                phone));
        }

        if (rows.Count == 0 && errors.Count == 0)
            errors.Add(new(
                header.RowNumber,
                "file",
                "NO_DATA_ROWS",
                "فایل باید حداقل یک ردیف داده داشته باشد."));

        return errors.Count == 0
            ? new(rows, errors)
            : new(Array.Empty<OrganizationRecipientImportRow>(), errors);
    }


    // Reuse the same bounded, formula-free XLSX/CSV parser for monthly needs.
    internal static async Task<(System.Text.Json.JsonElement[] Rows,IReadOnlyList<OrganizationRecipientImportError> Errors)> ParseMonthlyAsync(IFormFile file,CancellationToken ct)
    {
        var mapped=new List<System.Text.Json.JsonElement>();
        var result=await ParseCoreAsync(file,ct,input=>{
          var rows=input.Where(r=>r.Cells.Any(c=>!string.IsNullOrWhiteSpace(c.Value))).ToArray();
          if(rows.Length<2||rows.Length>101||rows.Any(r=>r.Cells.Any(c=>c.HasFormula)))return FileError("MONTHLY_ROWS","قالب ماهانه باید ۱ تا ۱۰۰ ردیف بدون فرمول داشته باشد.");
          string[] required=["membershipId","provinceId","cityId","health","hardship","age","size","care","education","evidenceReference","expectedVersion","displayName","healthDetail","hardshipDetail","ageDetail","sizeDetail","careDetail","educationDetail"];
          var headers=rows[0].Cells.Select(c=>c.Value.Trim().TrimStart('\uFEFF')).ToArray();
          if(!headers.SequenceEqual(required,StringComparer.Ordinal))return FileError("MONTHLY_COLUMNS","ستون‌ها باید مطابق قالب ماهانه باشند.");
          var errors=new List<OrganizationRecipientImportError>();var members=new HashSet<Guid>();
          foreach(var row in rows.Skip(1)){
            string Cell(int i)=>i<row.Cells.Count?row.Cells[i].Value.Trim():"";
            bool Score(int i,out int n)=>int.TryParse(Cell(i),NumberStyles.None,CultureInfo.InvariantCulture,out n)&&n>=0&&n<=3;
            var cityOk=Guid.TryParse(Cell(2),out var city);
            if(row.Cells.Count>required.Length||!Guid.TryParse(Cell(0),out var member)||member==Guid.Empty||!members.Add(member)||!Guid.TryParse(Cell(1),out var province)||province==Guid.Empty||(Cell(2)!=""&&(!cityOk||city==Guid.Empty))||!Score(3,out var h)||!Score(4,out var hard)||!Score(5,out var age)||!Score(6,out var size)||!Score(7,out var care)||!Score(8,out var education)||Cell(9).Length is <1 or >240||!int.TryParse(Cell(10),NumberStyles.None,CultureInfo.InvariantCulture,out var version)||version<0||Enumerable.Range(12,6).Any(i=>Cell(i).Length is <1 or >240)){
              errors.Add(new(row.RowNumber,"file","MONTHLY_ROW_INVALID","شناسه، امتیازها یا سند این ردیف معتبر نیست."));continue;
            }
            mapped.Add(System.Text.Json.JsonSerializer.SerializeToElement(new{membershipId=member,provinceId=province,cityId=cityOk?(Guid?)city:null,scores=new{health=h,hardship=hard,age,size,care,education},evidenceReference=Cell(9),expectedVersion=version,indicators=new{health=Cell(12),hardship=Cell(13),age=Cell(14),size=Cell(15),care=Cell(16),education=Cell(17)}}));
          }
          return new(Array.Empty<OrganizationRecipientImportRow>(),errors);
        });
        return(result.Errors.Count==0?mapped.ToArray():Array.Empty<System.Text.Json.JsonElement>(),result.Errors);
    }

    private static string? CanonicalHeader(string raw)
    {
        var value = raw.Trim().TrimStart('\uFEFF');
        return value switch
        {
            "displayName" or "نام" or "نام و عنوان نمایشی" =>
                "displayName",
            "externalReference" or "شناسه" or "شناسه موردنیاز" or
                "شناسه موردنیاز سازمان" =>
                "externalReference",
            "phone" or "شماره همراه" or "شماره تلفن همراه" or
                "شماره همراه در صورت نیاز" =>
                "phone",
            _ => null
        };
    }

    private static OrganizationRecipientImportParseResult FileError(
        string code,
        string message) =>
        new(
            Array.Empty<OrganizationRecipientImportRow>(),
            [new OrganizationRecipientImportError(
                0,
                "file",
                code,
                message)]);
}
