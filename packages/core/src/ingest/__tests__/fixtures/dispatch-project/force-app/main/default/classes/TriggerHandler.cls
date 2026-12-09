public virtual with sharing class TriggerHandler {
    public void run() {
        if (Trigger.isBefore && Trigger.isInsert) {
            this.beforeInsert();
        }
    }

    protected virtual void beforeInsert() {
    }
}
