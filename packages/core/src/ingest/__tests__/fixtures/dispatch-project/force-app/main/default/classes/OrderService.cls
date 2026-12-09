public with sharing class OrderService {
    public class Line {
        public Decimal total() {
            return 1;
        }
    }

    public static Decimal sum() {
        return new Line().total();
    }
}
