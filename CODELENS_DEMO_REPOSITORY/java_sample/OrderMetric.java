package java_sample;

public class OrderMetric {
    public double calculateScore(int items, double total) {
        if (items <= 0) {
            return 0.0;
        }
        return normalize(total / items);
    }

    private double normalize(double val) {
        if (val > 100.0) {
            return 100.0;
        }
        return val;
    }

    public static void main(String[] args) {
        OrderMetric metric = new OrderMetric();
        System.out.println("Order score: " + metric.calculateScore(3, 240.0));
    }
}
