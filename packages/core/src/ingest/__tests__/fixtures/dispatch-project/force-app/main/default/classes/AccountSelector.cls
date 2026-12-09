public with sharing class AccountSelector {
    public List<Account> selectByIds(Set<Id> ids) {
        return [SELECT Id, Region_Code__c FROM Account WHERE Id IN :ids];
    }
}
