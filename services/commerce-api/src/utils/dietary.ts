import type { Allergen, DietaryPreference, Dish, VegType } from '@twiggy/database';
import { ApiError } from '../errors.js';

export interface DietaryProfile {
  diet: DietaryPreference;
  allergens: readonly Allergen[];
}

export interface DishComplianceResult {
  allowed: boolean;
  dietViolation: string | null;
  conflictingAllergens: Allergen[];
}

export function allowedVegTypesForDiet(diet: DietaryPreference): VegType[] {
  switch (diet) {
    case 'jain':
    case 'veg':
      return ['veg'];
    case 'eggetarian':
      return ['veg', 'egg'];
    case 'nonveg':
      return ['veg', 'egg', 'nonveg'];
  }
}

export function checkDishCompliance(
  dish: Pick<Dish, 'id' | 'name' | 'vegType' | 'jainFriendly' | 'allergens'>,
  profile: DietaryProfile,
): DishComplianceResult {
  let dietViolation: string | null = null;

  if (profile.diet === 'jain') {
    if (dish.vegType !== 'veg' || !dish.jainFriendly) {
      dietViolation = `Dish "${dish.name}" (${dish.id}) is not Jain-friendly.`;
    }
  } else if (profile.diet === 'veg') {
    if (dish.vegType !== 'veg') {
      dietViolation = `Dish "${dish.name}" (${dish.id}) is "${dish.vegType}" and violates vegetarian preference.`;
    }
  } else if (profile.diet === 'eggetarian') {
    if (dish.vegType === 'nonveg') {
      dietViolation = `Dish "${dish.name}" (${dish.id}) is non-veg and violates eggetarian preference.`;
    }
  }

  const userAllergens = new Set(profile.allergens);
  const conflictingSet = new Set<Allergen>();

  for (const allergen of dish.allergens) {
    if (userAllergens.has(allergen)) {
      conflictingSet.add(allergen);
    }
  }
  // Defense in depth: egg-type dishes always conflict with an egg allergy.
  if (dish.vegType === 'egg' && userAllergens.has('egg')) {
    conflictingSet.add('egg');
  }

  const conflictingAllergens = [...conflictingSet];
  return {
    allowed: dietViolation === null && conflictingAllergens.length === 0,
    dietViolation,
    conflictingAllergens,
  };
}

export function assertDishAllowedForProfile(
  dish: Pick<Dish, 'id' | 'name' | 'vegType' | 'jainFriendly' | 'allergens'>,
  profile: DietaryProfile,
): void {
  const compliance = checkDishCompliance(dish, profile);
  if (compliance.dietViolation) {
    throw new ApiError(400, 'DIETARY_RESTRICTION_VIOLATION', compliance.dietViolation, {
      dishId: dish.id,
      diet: profile.diet,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
    });
  }
  if (compliance.conflictingAllergens.length > 0) {
    throw new ApiError(
      400,
      'ALLERGEN_RESTRICTION_VIOLATION',
      `Dish "${dish.name}" (${dish.id}) contains restricted allergen(s): ${compliance.conflictingAllergens.join(', ')}.`,
      {
        dishId: dish.id,
        allergens: compliance.conflictingAllergens,
      },
    );
  }
}
