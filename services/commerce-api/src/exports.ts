export { createApp } from './app.js';
export { DEFAULT_CONFIG_VALUES, type CommerceApiConfig } from './config.js';
export { ApiError } from './errors.js';
export {
  createRequireAuth,
  signAuthToken,
  verifyAuthToken,
  type AuthPayload,
} from './middleware/auth.js';
export {
  createEvalTokenUser,
  getAuthenticatedUser,
  loginUser,
  signupUser,
  type AuthServiceDeps,
} from './services/auth.service.js';
export {
  getRestaurantById,
  getRestaurantMenu,
  listRestaurants,
  type ListRestaurantsQuery,
  type RestaurantMenuQuery,
} from './services/restaurant.service.js';
export {
  addCartItem,
  clearCart,
  formatCartResponse,
  getCart,
  removeCartItem,
  updateCartItemQuantity,
} from './services/cart.service.js';
export {
  cancelOrder,
  formatOrderResponse,
  getOrderById,
  listOrders,
  placeOrder,
  previewOrder,
  type OrderPlaceInput,
  type OrderPreviewInput,
  type OrderServiceDeps,
} from './services/order.service.js';
export {
  advanceOrderStatus,
  getAllowedNextStatuses,
  getNextLinearStatus,
  isOrderCancellable,
  isValidOrderTransition,
  startOrderSimulator,
  syncAllActiveSimulatedOrders,
  syncSimulatedOrderStatus,
} from './services/order-simulator.service.js';
export {
  allowedVegTypesForDiet,
  assertDishAllowedForProfile,
  checkDishCompliance,
  type DietaryProfile,
} from './utils/dietary.js';
export { calculateDeliveryEta, haversineDistanceKm } from './utils/eta.js';
export { computeOrderTotals } from './utils/pricing.js';
