export class TrainingNotFoundError extends Error {
  constructor(message = "Plantilla o recurso no encontrado") {
    super(message);
    this.name = "TrainingNotFoundError";
  }
}

export class TrainingForbiddenError extends Error {
  constructor(message = "No tienes permiso para realizar esta acción") {
    super(message);
    this.name = "TrainingForbiddenError";
  }
}

export type TemplateSessionErrorField =
  | "dayOffset"
  | "distanceKm"
  | "pace"
  | "duration"
  | "metrics";

export type TemplateSessionFieldErrors = Partial<
  Record<TemplateSessionErrorField, string>
>;

export type TemplateValidationFieldErrors = {
  name?: string;
  sessions?: Record<number, TemplateSessionFieldErrors>;
};

export class TrainingValidationError extends Error {
  readonly fieldErrors?: TemplateValidationFieldErrors;

  constructor(
    message = "Datos de entrenamiento inválidos",
    fieldErrors?: TemplateValidationFieldErrors,
  ) {
    super(message);
    this.name = "TrainingValidationError";
    this.fieldErrors = fieldErrors;
  }
}

export const SESSION_ALREADY_LOGGED = "SESSION_ALREADY_LOGGED" as const;
export const CUSTOMIZED_SESSION_ALREADY_EXISTS =
  "CUSTOMIZED_SESSION_ALREADY_EXISTS" as const;
export const SESSION_LINKED_TO_EVENT = "SESSION_LINKED_TO_EVENT" as const;
export const SESSION_LOG_ALREADY_EXISTS =
  "SESSION_LOG_ALREADY_EXISTS" as const;
export const SESSION_SUBSTITUTED = "SESSION_SUBSTITUTED" as const;
export const HEALTH_CONSENT_REQUIRED = "HEALTH_CONSENT_REQUIRED" as const;

export type TrainingConflictCode =
  | typeof SESSION_ALREADY_LOGGED
  | typeof CUSTOMIZED_SESSION_ALREADY_EXISTS
  | typeof SESSION_LINKED_TO_EVENT
  | typeof SESSION_LOG_ALREADY_EXISTS
  | typeof SESSION_SUBSTITUTED;

export type TrainingActionErrorCode =
  | TrainingConflictCode
  | typeof HEALTH_CONSENT_REQUIRED;

export class HealthConsentRequiredError extends Error {
  readonly code = HEALTH_CONSENT_REQUIRED;

  constructor(
    message = "Necesitas otorgar tu consentimiento explícito de datos de salud para guardar RPE o métricas cardíacas"
  ) {
    super(message);
    this.name = "HealthConsentRequiredError";
  }
}

export class TrainingConflictError extends Error {
  readonly code?: TrainingConflictCode;

  constructor(
    message = "Esta plantilla ya está asignada a este grupo para esa fecha",
    code?: TrainingConflictCode
  ) {
    super(message);
    this.name = "TrainingConflictError";
    this.code = code;
  }
}
