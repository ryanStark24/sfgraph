public with sharing class AccountTriggerHandler extends TriggerHandler {
    protected override void beforeInsert() {
        for (Account a : (List<Account>) Trigger.new) {
            a.Region_Code__c = 'AMER';
        }
    }
}
