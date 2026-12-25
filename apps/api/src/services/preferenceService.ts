import type { DatabaseSync } from "node:sqlite";

export interface FavoriteRestaurant {
  id: string;
  name: string;
  cuisine: string;
  order_count: number;
}

export interface TopDishPreference {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  order_count: number;
  last_price: number;
}

export interface UserPreferencesDTO {
  total_orders: number;
  favorite_restaurant: FavoriteRestaurant | null;
  favorite_cuisine: string | null;
  top_dishes: TopDishPreference[];
  avg_order_value: number | null;
  usual_suggestion: string | null;
  summary_for_prompt: string;
}

export function getUserPreferences(
  db: DatabaseSync,
  userId: string
): UserPreferencesDTO {
  const orderStats = db
    .prepare(
      `SELECT COUNT(*) AS cnt, AVG(total) AS avg_total
       FROM orders
       WHERE user_id = ? AND status != 'CANCELLED'`
    )
    .get(userId) as { cnt: number; avg_total: number | null };

  if (!orderStats || orderStats.cnt === 0) {
    return {
      total_orders: 0,
      favorite_restaurant: null,
      favorite_cuisine: null,
      top_dishes: [],
      avg_order_value: null,
      usual_suggestion: null,
      summary_for_prompt: "No past completed orders yet.",
    };
  }

  const favRest = db
    .prepare(
      `SELECT r.id, r.name, r.cuisine, COUNT(*) AS order_count
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = ? AND o.status != 'CANCELLED'
       GROUP BY r.id
       ORDER BY order_count DESC, MAX(o.placed_at) DESC
       LIMIT 1`
    )
    .get(userId) as FavoriteRestaurant | undefined;

  const favCuisineRow = db
    .prepare(
      `SELECT r.cuisine, COUNT(*) AS cnt
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = ? AND o.status != 'CANCELLED'
       GROUP BY r.cuisine
       ORDER BY cnt DESC
       LIMIT 1`
    )
    .get(userId) as { cuisine: string; cnt: number } | undefined;

  const topDishes = db
    .prepare(
      `SELECT oi.dish_id, oi.dish_name AS name, o.restaurant_id, r.name AS restaurant_name,
              SUM(oi.quantity) AS order_count, oi.unit_price AS last_price
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = ? AND o.status != 'CANCELLED'
       GROUP BY oi.dish_id
       ORDER BY order_count DESC, MAX(o.placed_at) DESC
       LIMIT 5`
    )
    .all(userId) as unknown as TopDishPreference[];

  const avgOrderValue =
    orderStats.avg_total !== null
      ? Math.round(orderStats.avg_total * 100) / 100
      : null;

  const usualDish = topDishes[0];
  const usualSuggestion = usualDish
    ? `${usualDish.name} from ${usualDish.restaurant_name} (${usualDish.restaurant_id}, dish ${usualDish.dish_id})`
    : null;

  const parts = [
    `Past orders: ${orderStats.cnt}.`,
    favRest
      ? `Favorite restaurant: ${favRest.name} (${favRest.id}, ${favRest.cuisine}, ${favRest.order_count} orders).`
      : null,
    usualDish
      ? `Usual dish: ${usualDish.name} (${usualDish.dish_id}) from ${usualDish.restaurant_name}, ordered ${usualDish.order_count} time(s).`
      : null,
    avgOrderValue !== null ? `Average order value: ₹${avgOrderValue}.` : null,
  ].filter(Boolean);

  return {
    total_orders: orderStats.cnt,
    favorite_restaurant: favRest ?? null,
    favorite_cuisine: favCuisineRow?.cuisine ?? null,
    top_dishes: topDishes,
    avg_order_value: avgOrderValue,
    usual_suggestion: usualSuggestion,
    summary_for_prompt: parts.join(" "),
  };
}
