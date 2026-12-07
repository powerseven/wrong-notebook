/** CEN 服务层错误：由 API 路由映射为对应的 HTTP 响应 */
export class CenNotFoundError extends Error {
    constructor(message = "CEN record not found") {
        super(message);
        this.name = "CenNotFoundError";
    }
}

export class CenVersionConflictError extends Error {
    constructor(readonly currentVersion: number) {
        super(`CEN trace version conflict: ${currentVersion}`);
        this.name = "CenVersionConflictError";
    }
}

export class CenForbiddenError extends Error {
    constructor(message = "CEN resource not owned by current user") {
        super(message);
        this.name = "CenForbiddenError";
    }
}

/** 用户输入的 CEN 参数冲突（如 from/to 相同），由路由映射为 400 */
export class CenValidationError extends Error {
    constructor(message = "Invalid CEN input") {
        super(message);
        this.name = "CenValidationError";
    }
}
