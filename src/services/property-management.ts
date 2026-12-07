import { requireSupabase } from '../supabase';
import { reportDataFailure } from '../data-errors';
import { isConfirmedPublishedUpdate, type PublishedPropertyResult } from '../published-property';
import { validateListingCompleteness } from '../property-completeness';
export type { PublishedPropertyResult } from '../published-property';

function reportedCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error &&
      typeof error.code === 'string') return error.code;
  return 'unknown';
}

export interface DraftPhoto {
  path: string;
  alt: string;
  primary: boolean;
}
export interface ManagedDraftImage {
  id: string;
  file?: File;
  storagePath?: string;
  altText?: string;
  pendingPath?: string;
  url: string;
  isPrimary: boolean;
  uploadState?: 'ready'|'uploading'|'uploaded'|'failed';
}

const allowedPhotoTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);

export function validatePhotoSelection(existingCount: number, files: File[]): File[] {
  if (existingCount + files.length > 30) throw new Error('Choose at most 30 photographs.');
  if (files.some(file => file.size <= 0 || file.size > 10 * 1024 * 1024 || !allowedPhotoTypes.has(file.type))) {
    throw new Error('Use non-empty JPG, PNG, WebP or AVIF photographs up to 10 MB each.');
  }
  return files;
}

export interface DraftRow {
  id:string;
  created_by:string|null;
  updated_at:string;
  status:string;
  review_status:string;
}

export async function updatePublishedProperty(
  propertyId: string,
  version: string,
  changes: Record<string, unknown>,
  amenities: string[],
  photos: DraftPhoto[],
): Promise<PublishedPropertyResult> {
  // Migration 028 returns one JSON object, not a TABLE result. Never fall back
  // to the old draft save after an ambiguous or rejected update.
  const client = requireSupabase();
  let result: Awaited<ReturnType<typeof client.rpc>>;
  try {
    result = await client.rpc('admin_update_published_property', {
      p_property_id: propertyId,
      p_expected_updated_at: version,
      p_changes: changes,
      p_amenities: [...new Set(amenities)],
      p_images: photos,
    });
  } catch {
    throw new Error('Published update could not be confirmed. Check the current listing before retrying.');
  }
  if (result.error) {
    reportDataFailure('published property update', result);
    if (result.error.code === '40001') throw new Error('The property has changed. Reopen the listing before retrying.');
    if (result.status >= 400 && result.status < 500 && ['22023', '23514', '42501', 'P0002', '23503', '23505'].includes(result.error.code)) {
      throw new Error('The database rejected the published update. Review the listing details or permissions before retrying.');
    }
    throw new Error('Published update could not be confirmed. Check the current listing before retrying.');
  }
  const row: unknown = result.data;
  if (!isConfirmedPublishedUpdate(row, propertyId, changes)) {
    throw new Error('Published update could not be confirmed. Check the current listing before retrying.');
  }
  return row;
}

export async function publishProperty(
  propertyId: string,
  expectedVersion: string,
  placement: { homepage: boolean; featured: boolean },
): Promise<PublishedPropertyResult> {
  const client = requireSupabase();
  const draft = await client.from('properties')
    .select(`reference,title,listing_type,price,currency,description,summary,address,latitude,longitude,verification_status,verification_level,
      location:locations(name,slug),property_type:property_types(name,slug),agent:agents(name,phone,email),
      images:property_images(storage_path,is_primary,position)`)
    .eq('id', propertyId)
    .maybeSingle();
  if (draft.error) {
    reportDataFailure('listing completeness check', draft);
    throw new Error('Listing completeness could not be checked. Retry before publishing.');
  }
  if (!draft.data) throw new Error('The listing could not be found.');
  const completeness = validateListingCompleteness(draft.data as unknown as {
    reference?: string | null;
    title?: string | null;
    listing_type?: string | null;
    price?: number | null;
    currency?: string | null;
    description?: string | null;
    summary?: string | null;
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    verification_status?: string | null;
    verification_level?: string | null;
    location?: { name?: string | null; slug?: string | null } | null;
    property_type?: { name?: string | null; slug?: string | null } | null;
    agent?: { name?: string | null; phone?: string | null; email?: string | null } | null;
    images?: Array<{ storage_path: string | null; is_primary: boolean }> | null;
  });
  if (!completeness.publishable) {
    throw new Error(`Listing is incomplete: ${completeness.missing.join(', ')}.`);
  }
  let request: Awaited<ReturnType<typeof client.rpc>>;
  try {
    request = await client.rpc('admin_publish_property', {
      p_property_id: propertyId,
      p_expected_updated_at: expectedVersion,
      p_show_on_homepage: placement.homepage,
      p_is_featured: placement.featured,
    }).single();
  } catch {
    const recovered = await client.from('properties')
      .select('id,status,review_status,is_available,is_featured,show_on_homepage,published_at,updated_at')
      .eq('id', propertyId).maybeSingle();
    if (recovered.error) {
      reportDataFailure('administrator property publication recovery', recovered);
      throw new Error('Publication could not be confirmed. The recoverable draft has been retained.');
    }
    const row = recovered.data as PublishedPropertyResult | null;
    if (row && row.id === propertyId && row.status === 'published' &&
        row.review_status === 'published' && row.is_available &&
        row.is_featured === placement.featured && row.show_on_homepage === placement.homepage) {
      return row;
    }
    throw new Error('Publication could not be confirmed. The recoverable draft has been retained.');
  }
  if (request.error) {
    reportDataFailure('administrator property publication', request);
    throw new Error(request.error.message || 'Property publication could not be confirmed.');
  }
  const data = request.data as PublishedPropertyResult | null;
  if (!data ||
      data.id !== propertyId ||
      data.status !== 'published' ||
      data.review_status !== 'published' ||
      data.is_available !== true ||
      data.show_on_homepage !== placement.homepage ||
      data.is_featured !== placement.featured ||
      !data.updated_at) {
    throw new Error('Publication could not be confirmed.');
  }
  return data;
}

type RecoveryResult<T> = {
  data: T | null;
  error: { code?: string | null } | null;
  status?: number;
};

async function verifyFinalizedDraft(
  propertyId: string,
  previousVersion: string,
  amenities: string[],
  photos: DraftPhoto[],
  submit: boolean,
) {
  const client = requireSupabase();
  let property: RecoveryResult<{ id: string; updated_at: string; review_status: string }>;
  try {
    property = await client.from('properties').select('id,updated_at,review_status')
      .eq('id', propertyId).maybeSingle();
  } catch {
    reportDataFailure('property finalization recovery read', { error: { code: 'network_error' } });
    return null;
  }
  if (property.error) {
    reportDataFailure('property finalization recovery read', property);
    return null;
  }
  const row = property.data;
  const expectedReviewState = submit ? 'submitted' : ['draft', 'changes_requested'].includes(row?.review_status ?? '');
  if (!row || row.id !== propertyId || row.updated_at === previousVersion ||
      (typeof expectedReviewState === 'string' ? row.review_status !== expectedReviewState : !expectedReviewState)) return null;

  let images: RecoveryResult<Array<{ storage_path: string; alt_text: string; position: number; is_primary: boolean }>>;
  let savedAmenities: RecoveryResult<Array<{ amenity_id: string }>>;
  try {
    [images, savedAmenities] = await Promise.all([
      client.from('property_images').select('storage_path,alt_text,position,is_primary')
        .eq('property_id', propertyId).order('position'),
      client.from('property_amenities').select('amenity_id').eq('property_id', propertyId),
    ]);
  } catch {
    reportDataFailure('property metadata finalization recovery read', { error: { code: 'network_error' } });
    return null;
  }
  if (images.error || savedAmenities.error) {
    if (images.error) reportDataFailure('property image finalization recovery read', images);
    if (savedAmenities.error) reportDataFailure('property amenity finalization recovery read', savedAmenities);
    return null;
  }
  const confirmedImages = images.data ?? [];
  const imagesMatch = confirmedImages.length === photos.length && photos.every((photo, index) => {
    const saved = confirmedImages[index];
    return saved?.storage_path === photo.path && saved.alt_text === photo.alt &&
      saved.position === index && saved.is_primary === photo.primary;
  });
  const expectedAmenities = [...new Set(amenities)].sort();
  const actualAmenities = (savedAmenities.data ?? []).map(item => item.amenity_id).sort();
  if (!imagesMatch || expectedAmenities.length !== actualAmenities.length ||
      expectedAmenities.some((id, index) => id !== actualAmenities[index])) return null;

  return { saved_property_id: propertyId, version: row.updated_at, review_state: row.review_status };
}

export async function recoverDraft(
  pendingId:string,
  actorId:string,
  insertPayload:Record<string,unknown>,
):Promise<DraftRow>{
  const client=requireSupabase();
  const lookup=await client.from('properties')
    .select('id,created_by,updated_at,status,review_status')
    .eq('id',pendingId).maybeSingle();
  if(lookup.error){reportDataFailure('property draft recovery status',lookup);throw new Error('Draft status unavailable. Retry verification.');}
  if(lookup.data){
    const row=lookup.data as DraftRow;
    if(row.created_by!==actorId||row.status!== 'draft'||!['draft','changes_requested'].includes(row.review_status)){
      throw new Error('Draft cannot be resumed. Reload your portfolio.');
    }
    return row;
  }
  const inserted=await client.from('properties').insert({...insertPayload,id:pendingId})
    .select('id,created_by,updated_at,status,review_status').maybeSingle();
  if(!inserted.error&&inserted.data){
    const row=inserted.data as DraftRow;
    if(row.id!==pendingId||row.created_by!==actorId)throw new Error('Draft could not be verified.');
    return row;
  }
  if(inserted.error)reportDataFailure('property draft creation',inserted);
  const retry=await client.from('properties')
    .select('id,created_by,updated_at,status,review_status')
    .eq('id',pendingId).maybeSingle();
  if(retry.error){reportDataFailure('property draft recovery verification',retry);throw new Error('Draft status unavailable. Retry verification.');}
  if(!retry.data){
    reportDataFailure('property draft creation verification',{
      status:retry.status,
      error:{code:inserted.error?.code??'unconfirmed_response'},
    });
    if(inserted.error?.code==='23505'){
      const message=inserted.error.message??'';
      if(message.includes('properties_reference_key')){
        throw new Error(
          'This property reference is already in use. '+
          'Enter a unique property reference before saving.'
        );
      }
      if(message.includes('properties_slug_key')){
        throw new Error(
          'This property URL slug is already in use. '+
          'Enter a unique slug before saving.'
        );
      }
      throw new Error(
        'A property with conflicting unique details already exists. '+
        'Check the reference and URL slug.'
      );
    }
    throw new Error(inserted.error?'Draft creation was not confirmed. Retry.':'Draft could not be created.');
  }
  const row=retry.data as DraftRow;
  if(row.created_by!==actorId||row.status!=='draft'||!['draft','changes_requested'].includes(row.review_status)){
    throw new Error('Draft cannot be resumed. Reload your portfolio.');
  }
  return row;
}

export async function finalizeDraft(
  propertyId: string,
  version: string,
  amenities: string[],
  photos: DraftPhoto[],
  submit: boolean,
) {
  const request = requireSupabase().rpc('finalize_property_draft', {
    p_property_id: propertyId,
    p_expected_updated_at: version,
    p_amenities: [...new Set(amenities)],
    p_images: photos,
    p_submit: submit,
  }).single();
  let result: Awaited<typeof request>;
  try {
    result = await request;
  } catch {
    reportDataFailure('property draft finalization', { error: { code: 'network_error' } });
    const recovered = await verifyFinalizedDraft(propertyId, version, amenities, photos, submit);
    if (recovered) return recovered;
    throw new Error('Draft finalization was not confirmed. Refresh before retrying.');
  }
  const data = result.data as { saved_property_id: string; version: string; review_state: string } | null;
  if (result.error) {
    reportDataFailure('property draft finalization', result);
    const recovered = await verifyFinalizedDraft(propertyId, version, amenities, photos, submit);
    if (recovered) return recovered;
  }
  if (result.error || !data || data.saved_property_id !== propertyId || !data.version ||
      (submit ? data.review_state !== 'submitted' : !['draft','changes_requested'].includes(data.review_state))) {
    if (!result.error) reportDataFailure('property draft finalization', { status: result.status, error: { code: 'unconfirmed_response' } });
    throw new Error('Draft finalization was not confirmed. Refresh before retrying.');
  }
  return data;
}

export async function uploadDraftPhotos(
  propertyId: string,
  images: ManagedDraftImage[],
  title: string,
  onProgress?: (completed: number, total: number) => void,
  isCurrent: () => boolean = () => true,
): Promise<DraftPhoto[]> {
  if (images.length > 30) throw new Error('Use no more than 30 photographs.');
  const storage = requireSupabase().storage.from('property-media');
  const primary = Math.max(0, images.findIndex(image => image.isPrimary));
  const totalUploads = images.filter(image => image.file).length;
  let completedUploads = 0;
  onProgress?.(0, totalUploads);
  for (const image of images) {
    if (!isCurrent()) throw new Error('Your verified session changed. Sign in again.');
    if (!image.file) continue;
    const file = image.file;
    if (!['image/jpeg','image/png','image/webp','image/avif'].includes(file.type) ||
        file.size <= 0 || file.size > 10 * 1024 * 1024) {
      throw new Error('Unsupported photograph or file too large.');
    }
    const resultPath = `${propertyId}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9.-]/g, '_').replace(/\.{2,}/g, '_').slice(0, 180) || 'photo'}`;
    image.pendingPath = resultPath;
    image.uploadState = 'uploading';
    onProgress?.(completedUploads, totalUploads);
    let result: Awaited<ReturnType<typeof storage.upload>>;
    try {
      result = await storage.upload(resultPath, file, { contentType: file.type, upsert: false });
    } catch {
      reportDataFailure('property media upload', { error: { code: 'network_error' } });
      image.uploadState = 'failed';
      onProgress?.(completedUploads, totalUploads);
      throw new Error('Photograph upload was not confirmed. Draft retained; retry with a new upload path.');
    }
    if (result.error || result.data?.path !== resultPath) {
      if (result.error) {
        const statusCode = typeof result.error === 'object' && result.error !== null &&
          'statusCode' in result.error && typeof result.error.statusCode === 'string'
          ? Number(result.error.statusCode) : undefined;
        reportDataFailure('property media upload', {
          status: Number.isFinite(statusCode) ? statusCode : undefined,
          error: { code: reportedCode(result.error) },
        });
      } else {
        reportDataFailure('property media upload', { error: { code: 'unexpected_path' } });
      }
      image.uploadState = 'failed';
      onProgress?.(completedUploads, totalUploads);
      throw new Error('Photograph upload was not confirmed. Draft retained; retry with a new upload path.');
    }
    image.storagePath = resultPath;
    image.uploadState = 'uploaded';
    image.file = undefined;
    completedUploads += 1;
    onProgress?.(completedUploads, totalUploads);
  }
  return images.map((image, index) => {
    if (!image.storagePath || !image.storagePath.startsWith(`${propertyId}/`)) {
      throw new Error('Photograph not available for this draft.');
    }
    return { path: image.storagePath, alt: image.altText?.trim() ? image.altText : `${title} property photograph`.slice(0, 300), primary: index === primary };
  });
}
