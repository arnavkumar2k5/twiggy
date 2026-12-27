export type DietaryPreference = 'veg' | 'nonveg' | 'jain' | 'eggetarian';
export type Allergen = 'dairy' | 'egg' | 'gluten' | 'peanut' | 'shellfish' | 'soy' | 'tree_nut';

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  id: string;
  userId: string;
  diet: DietaryPreference;
  allergens: Allergen[];
  city: string;
  budget: number | null;
  budgetInr: number | null;
  deliveryAddress: string | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
  maxSpiceLevel: number | null;
}

export interface SessionData {
  user: SafeUser;
  profile: UserProfile;
}

export interface ToolTraceItem {
  id?: string;
  toolName: string;
  inputSummary: Record<string, unknown>;
  status: 'running' | 'success' | 'error';
  resultSummary?: string;
  durationMs?: number;
  errorCode?: string;
  order?: number;
}

export interface PendingConfirmationSummary {
  required: boolean;
  requiresHighValue: boolean;
  totalInr: number | null;
  expiresAt: string | null;
}

export interface ConversationSummary {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTraces?: ToolTraceItem[] | null;
  createdAt: string;
}

export interface CartRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  isOpen: boolean;
  openHours: string;
  rating: number;
}

export interface CartItem {
  id: string;
  dishId: string;
  name: string;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  prepMinutes: number;
  quantity: number;
  unitPriceInr: number;
  lineTotalInr: number;
}

export interface CartData {
  id: string | null;
  status: string;
  restaurant: CartRestaurant | null;
  items: CartItem[];
  itemCount: number;
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
}

export interface OrderPreviewData {
  confirmationId: string;
  expiresAt: string;
  ttlSeconds: number;
  requiresExtraConfirmation: boolean;
  highValueThresholdInr: number;
  restaurant: CartRestaurant & { description?: string };
  items: Array<{
    dishId: string;
    name: string;
    vegType: 'veg' | 'egg' | 'nonveg';
    jainFriendly: boolean;
    allergens: Allergen[];
    prepMinutes: number;
    quantity: number;
    unitPriceInr: number;
    lineTotalInr: number;
  }>;
  pricing: {
    subtotalInr: number;
    deliveryFeeInr: number;
    totalInr: number;
  };
  eta: {
    prepMinutes: number;
    travelMinutes: number;
    estimatedMinutes: number;
    distanceKm: number | null;
    etaSource: 'haversine_estimated' | 'fallback_no_coordinates';
    disclaimer: string;
  };
  delivery: {
    address: string;
    lat: number | null;
    lng: number | null;
  };
  compliance: {
    diet: DietaryPreference;
    allergensChecked: Allergen[];
    validated: boolean;
  };
}

export type OrderStatus =
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface OrderSimulationInfo {
  enabled: boolean;
  stepIntervalMs: number;
  nextStatus: OrderStatus | null;
  nextStatusAt: string | null;
  estimatedDeliveryAt: string | null;
}

export interface OrderData {
  id: string;
  restaurantId: string;
  status: OrderStatus;
  deliveryAddress: string;
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
  estimatedMinutes: number | null;
  specialInstructions: string | null;
  cancellationReason: string | null;
  simulation?: OrderSimulationInfo;
  timestamps: {
    createdAt: string;
    updatedAt: string;
    placedAt: string | null;
    acceptedAt: string | null;
    preparingAt: string | null;
    outForDeliveryAt: string | null;
    deliveredAt: string | null;
    cancelledAt: string | null;
  };
  restaurant?: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    openHours: string;
    isOpen: boolean;
    rating: number;
  };
  items?: Array<{
    id: string;
    dishId: string;
    dishName: string;
    vegType: 'veg' | 'egg' | 'nonveg';
    quantity: number;
    unitPriceInr: number;
    lineTotalInr: number;
  }>;
}

export type StreamEvent =
  | { type: 'start'; conversationId: string }
  | {
      type: 'tool_start';
      id: string;
      toolName: string;
      inputSummary: Record<string, unknown>;
      order: number;
    }
  | {
      type: 'tool_end';
      id: string;
      toolName: string;
      status: 'success' | 'error';
      resultSummary: string;
      durationMs: number;
      errorCode?: string;
      order: number;
    }
  | { type: 'text_delta'; delta: string }
  | {
      type: 'done';
      conversationId: string;
      message: string;
      toolTraces: ToolTraceItem[];
      pendingConfirmation: PendingConfirmationSummary | null;
    }
  | { type: 'error'; code: string; message: string };
