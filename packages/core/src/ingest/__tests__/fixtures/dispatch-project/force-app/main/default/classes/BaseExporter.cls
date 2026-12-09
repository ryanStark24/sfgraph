public abstract with sharing class BaseExporter {
    public abstract String format();

    public String export() {
        return format();
    }
}
