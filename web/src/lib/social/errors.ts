// Errors of the Contact service; the Server Action turns each one into its HTTP status

// 403: the user is in no club, so they cannot ask for Contacts
export class ContactForbiddenError extends Error {
  constructor(message = "Necesitas pertenecer a un club para añadir Contacts") {
    super(message);
    this.name = "ContactForbiddenError";
  }
}

// 404: no shared Group (or the user asked themselves): the other user is not visible
export class ContactNotFoundError extends Error {
  constructor(message = "Usuario no encontrado") {
    super(message);
    this.name = "ContactNotFoundError";
  }
}

// 409: a request between the two already exists, or they are already Contacts
export class ContactAlreadyExistsError extends Error {
  constructor(message = "Ya existe una solicitud o ya sois Contacts") {
    super(message);
    this.name = "ContactAlreadyExistsError";
  }
}
