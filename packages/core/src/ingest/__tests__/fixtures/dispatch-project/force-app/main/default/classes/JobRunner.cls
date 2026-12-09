public with sharing class JobRunner {
    public static void kickoff() {
        runAll(new NightlyJob());
        runAll(new ReportJob());
    }

    public static void runAll(IRunnable job) {
        job.run();
    }
}
