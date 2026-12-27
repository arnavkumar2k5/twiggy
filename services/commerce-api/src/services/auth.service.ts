import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import type {
  Allergen,
  DietaryPreference,
  PrismaClient,
  User,
  UserProfile,
} from '@twiggy/database';
import { ApiError } from '../errors.js';
import { signAuthToken } from '../middleware/auth.js';

const BCRYPT_SALT_ROUNDS = 10;

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function toSafeUser(user: User): SafeUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function toProfileResponse(profile: UserProfile | null) {
  if (!profile) return null;
  return {
    id: profile.id,
    userId: profile.userId,
    diet: profile.diet,
    allergens: profile.allergens,
    city: profile.city,
    budget: profile.budgetInr,
    budgetInr: profile.budgetInr,
    deliveryAddress: profile.defaultAddress,
    deliveryLat: profile.defaultLat,
    deliveryLng: profile.defaultLng,
    maxSpiceLevel: profile.maxSpiceLevel,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

export interface SignupInput {
  email: string;
  password: string;
  name: string;
  phone?: string;
  diet: DietaryPreference;
  allergens: Allergen[];
  city: string;
  budget?: number;
  budgetInr?: number;
  deliveryAddress?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  maxSpiceLevel?: number;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface EvalTokenInput {
  diet: DietaryPreference;
  allergens: Allergen[];
  city: string;
  budget?: number;
  deliveryAddress?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  maxSpiceLevel?: number;
}

export interface AuthServiceDeps {
  prisma: PrismaClient;
  jwtSecret: string;
  jwtExpiresIn: string;
}

export async function signupUser(deps: AuthServiceDeps, input: SignupInput) {
  const email = input.email.trim().toLowerCase();
  const existing = await deps.prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    throw new ApiError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);
  const budgetInr = input.budgetInr ?? input.budget ?? null;

  const user = await deps.prisma.user.create({
    data: {
      email,
      name: input.name,
      phone: input.phone ?? null,
      passwordHash,
      profile: {
        create: {
          diet: input.diet,
          allergens: [...new Set(input.allergens)],
          city: input.city,
          budgetInr,
          defaultAddress: input.deliveryAddress ?? null,
          defaultLat: input.deliveryLat ?? null,
          defaultLng: input.deliveryLng ?? null,
          maxSpiceLevel: input.maxSpiceLevel ?? null,
        },
      },
    },
    include: { profile: true },
  });

  const token = signAuthToken(
    { userId: user.id, email: user.email },
    deps.jwtSecret,
    deps.jwtExpiresIn,
  );

  return {
    token,
    user: toSafeUser(user),
    profile: toProfileResponse(user.profile),
  };
}

export async function loginUser(deps: AuthServiceDeps, input: LoginInput) {
  const email = input.email.trim().toLowerCase();
  const user = await deps.prisma.user.findUnique({
    where: { email },
    include: { profile: true },
  });

  if (!user || !user.passwordHash) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const passwordMatches = await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordMatches) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const token = signAuthToken(
    { userId: user.id, email: user.email },
    deps.jwtSecret,
    deps.jwtExpiresIn,
  );

  return {
    token,
    user: toSafeUser(user),
    profile: toProfileResponse(user.profile),
  };
}

export async function getAuthenticatedUser(prisma: PrismaClient, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });

  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'Authenticated user no longer exists.');
  }

  return {
    user: toSafeUser(user),
    profile: toProfileResponse(user.profile),
  };
}

export interface UpdateProfileInput {
  name?: string;
  phone?: string | null;
  diet?: DietaryPreference;
  allergens?: Allergen[];
  city?: string;
  budgetInr?: number | null;
  budget?: number | null;
  deliveryAddress?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  maxSpiceLevel?: number | null;
}

export async function updateAuthenticatedUserProfile(
  prisma: PrismaClient,
  userId: string,
  input: UpdateProfileInput,
) {
  const existing = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  if (!existing || !existing.profile) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'Authenticated user or profile not found.');
  }

  const budgetValue =
    input.budgetInr !== undefined
      ? input.budgetInr
      : input.budget !== undefined
        ? input.budget
        : undefined;

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      profile: {
        update: {
          ...(input.diet !== undefined ? { diet: input.diet } : {}),
          ...(input.allergens !== undefined ? { allergens: [...new Set(input.allergens)] } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(budgetValue !== undefined ? { budgetInr: budgetValue } : {}),
          ...(input.deliveryAddress !== undefined ? { defaultAddress: input.deliveryAddress } : {}),
          ...(input.deliveryLat !== undefined ? { defaultLat: input.deliveryLat } : {}),
          ...(input.deliveryLng !== undefined ? { defaultLng: input.deliveryLng } : {}),
          ...(input.maxSpiceLevel !== undefined ? { maxSpiceLevel: input.maxSpiceLevel } : {}),
        },
      },
    },
    include: { profile: true },
  });

  return {
    user: toSafeUser(updated),
    profile: toProfileResponse(updated.profile),
  };
}

export async function createEvalTokenUser(
  deps: AuthServiceDeps,
  input: EvalTokenInput,
): Promise<{ token: string }> {
  const id = randomUUID();
  const email = `eval-${id}@twiggy.local`;

  const user = await deps.prisma.user.create({
    data: {
      email,
      name: `Eval User ${id.slice(0, 8)}`,
      passwordHash: null,
      profile: {
        create: {
          diet: input.diet,
          allergens: [...new Set(input.allergens)],
          city: input.city,
          budgetInr: input.budget ?? null,
          defaultAddress: input.deliveryAddress ?? null,
          defaultLat: input.deliveryLat ?? null,
          defaultLng: input.deliveryLng ?? null,
          maxSpiceLevel: input.maxSpiceLevel ?? null,
        },
      },
    },
  });

  const token = signAuthToken(
    { userId: user.id, email: user.email },
    deps.jwtSecret,
    deps.jwtExpiresIn,
  );

  return { token };
}
