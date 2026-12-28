import { type ArgumentMetadata, Injectable, StandardSchemaValidationPipe } from '@nestjs/common';
import { AppException, type ErrorDetail } from '../errors/index.js';

type PathSegment = PropertyKey | { readonly key: PropertyKey };

export interface SchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PathSegment> | undefined;
}

function segmentKey(segment: PathSegment): string {
  return String(typeof segment === 'object' ? segment.key : segment);
}

function unrecognizedKeys(issue: SchemaIssue): string[] | undefined {
  if (!('code' in issue) || issue.code !== 'unrecognized_keys' || !('keys' in issue)) {
    return undefined;
  }
  return Array.isArray(issue.keys) ? issue.keys.map(String) : undefined;
}

export const MAX_VALIDATION_DETAILS = 50;

export const OMITTED_DETAILS: ErrorDetail = {
  field: '',
  message: 'Further validation errors were omitted',
};

export function toFieldErrors(issues: readonly SchemaIssue[], parameter?: string): ErrorDetail[] {
  const details = issues.slice(0, MAX_VALIDATION_DETAILS + 1).flatMap((issue) => {
    const path = [...(parameter ? [parameter] : []), ...(issue.path ?? []).map(segmentKey)];
    const keys = unrecognizedKeys(issue);
    if (keys) {
      return keys.map((key) => ({ field: [...path, key].join('.'), message: 'Unknown field' }));
    }
    return [{ field: path.join('.'), message: issue.message }];
  });
  return details.length > MAX_VALIDATION_DETAILS
    ? [...details.slice(0, MAX_VALIDATION_DETAILS), { ...OMITTED_DETAILS }]
    : details;
}

@Injectable()
export class RequestValidationPipe extends StandardSchemaValidationPipe {
  // A value validated alone, such as @Param('id'), has no path, so its name becomes the field.
  override async transform<T = unknown>(value: T, metadata: ArgumentMetadata): Promise<T> {
    const { schema, data } = metadata;
    if (!schema || !this.toValidate(metadata)) {
      return value;
    }
    this.stripProtoKeys(value);
    const result = await this.validate<T>(value, schema, this.validateOptions);
    if (result.issues) {
      throw new AppException('E_VALIDATION', { details: toFieldErrors(result.issues, data) });
    }
    return result.value;
  }
}
