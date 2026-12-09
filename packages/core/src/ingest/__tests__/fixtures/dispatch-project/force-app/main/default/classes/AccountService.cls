public with sharing class AccountService {
    public static String regionOf(Id accountId) {
        AccountSelector selector = new AccountSelector();
        Account a = selector.selectByIds(new Set<Id>{ accountId })[0];
        return a.Region_Code__c;
    }

    public static void assignRegion(List<Account> accounts) {
        for (Account a : accounts) {
            a.Region_Code__c = 'EMEA';
        }
    }
}
