public with sharing class ShipmentPlanner {
    public class Line {
        public Decimal total() {
            return 2;
        }
    }

    public static Decimal plan() {
        return new Line().total();
    }
}
