
import bcrypt from "bcrypt";
import { z } from "zod";

import User from "../models/user.model.js";

const BCRYPT_SALT_ROUNDS = 12;

export const registrationInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required.")
    .max(100, "Name must be at most 100 characters."),

  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid email address."),

  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password must be at most 128 characters.")
    .refine(
      (password) => Buffer.byteLength(password, "utf8") <= 72,
      "Password is too long.",
    ),
});

export type RegistrationInput = z.infer<typeof registrationInputSchema>;

export interface RegisteredUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: Date;
}

export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super("An account with this email already exists.");
    this.name = "EmailAlreadyRegisteredError";
  }
}

const isDuplicateEmailError = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }

  if (error.code !== 11000) {
    return false;
  }

  const keyPattern =
    "keyPattern" in error ? error.keyPattern : undefined;

  const keyValue =
    "keyValue" in error ? error.keyValue : undefined;

  return (
    (typeof keyPattern === "object" &&
      keyPattern !== null &&
      "email" in keyPattern) ||
    (typeof keyValue === "object" &&
      keyValue !== null &&
      "email" in keyValue)
  );
};

/** Validates and creates a local account, returning only safe public user details. */
export const registerUser = async (
  input: unknown,
): Promise<RegisteredUser> => {
  const registration = registrationInputSchema.parse(input);

  const passwordHash = await bcrypt.hash(
    registration.password,
    BCRYPT_SALT_ROUNDS,
  );

  try {
    const user = await User.create({
      name: registration.name,
      email: registration.email,
      passwordHash,
      emailVerified: false,
      authProviders: ["local"],
    });

    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
    };
  } catch (error) {
    if (isDuplicateEmailError(error)) {
      throw new EmailAlreadyRegisteredError();
    }

    throw error;
  }
};
