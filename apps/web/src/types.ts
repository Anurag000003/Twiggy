export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  is_eval: boolean;
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface Cart {
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
  distance_km: number | null;
  travel_minutes: number | null;
  eta_minutes: number | null;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number | null;
  delivery_address: string;
  default_budget: number;
  exceeds_default_budget: boolean;
  budget_delta: number;
  requires_high_value_ack: boolean;
  high_value_threshold: number;
  high_value_warning: string | null;
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
}

export interface OrderEvent {
  status: OrderStatus;
  note: string;
  created_at: string;
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  placed_at: string;
  updated_at: string;
  cancelled_at: string | null;
  items: OrderItem[];
  events: OrderEvent[];
}

export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  is_error?: boolean;
  duration_ms?: number;
  summary?: string;
  pending?: boolean;
}

export interface ChatMetrics {
  provider: string;
  model: string;
  latency_ms: number;
  tool_calls: number;
  estimated_cost_usd: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system_status";
  content: string;
  tool_calls?: ToolTrace[];
  preview?: OrderPreview | null;
  order?: Order | null;
  metrics?: ChatMetrics;
  streaming?: boolean;
  created_at: string;
}

export interface UserPreferences {
  total_orders: number;
  favorite_restaurant: { id: string; name: string; cuisine: string; order_count: number } | null;
  favorite_cuisine: string | null;
  top_dishes: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    order_count: number;
    last_price: number;
  }>;
  avg_order_value: number | null;
  usual_suggestion: string | null;
}

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
];

export const COMMON_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
];
