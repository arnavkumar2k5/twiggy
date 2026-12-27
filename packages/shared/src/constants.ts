export const DIETARY_PREFERENCES = ['veg', 'nonveg', 'jain', 'eggetarian'] as const;
export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export const ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
] as const;

export const SUPPORTED_CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
] as const;

export const EXPECTED_RESTAURANT_COUNT = 120;
export const EXPECTED_DISH_COUNT = 3000;
export const EXPECTED_DISHES_PER_RESTAURANT = 25;

export const RESTAURANT_ID_PATTERN = /^R\d{3}$/;
export const DISH_ID_PATTERN = /^D\d{4}$/;
export const OPEN_HOURS_PATTERN = /^\d{2}:\d{2}-\d{2}:\d{2}$/;

export const DEFAULT_HIGH_VALUE_ORDER_THRESHOLD_INR = 2000;
export const DEFAULT_ORDER_CONFIRMATION_TTL_SECONDS = 300;
export const DEFAULT_ORDER_SIMULATOR_STEP_MS = 15_000;
export const DELIVERY_FEE_FLAT_INR = 30;
export const FREE_DELIVERY_THRESHOLD_INR = 500;
export const DEFAULT_TRAVEL_FALLBACK_MINUTES = 20;
export const DEFAULT_URBAN_SPEED_KMH = 22;
export const ROAD_DISTANCE_MULTIPLIER = 1.3;
export const MAX_CART_ITEM_QUANTITY = 50;

export const ORDER_LIFECYCLE_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export const CANCELLABLE_ORDER_STATUSES = ['PLACED', 'ACCEPTED'] as const;

export const ORDER_ALLOWED_TRANSITIONS = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
  PENDING_CONFIRMATION: ['PLACED', 'CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
} as const;
