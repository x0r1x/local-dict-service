export type ApiFieldError = { field: string | null; code: string; msg: string };

export class ApiError extends Error {
  status: number;
  code: string | null;
  detail: string;
  errors: unknown;

  constructor(init: {
    status: number;
    code: string | null;
    detail: string;
    errors: unknown;
  }) {
    super(init.detail);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.detail = init.detail;
    this.errors = init.errors;
  }
}
