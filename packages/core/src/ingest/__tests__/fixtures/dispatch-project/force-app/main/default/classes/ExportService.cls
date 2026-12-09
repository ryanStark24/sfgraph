public with sharing class ExportService {
    public static String runCsv() {
        BaseExporter e = new CsvExporter();
        return e.export();
    }
}
