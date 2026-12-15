import { ADMIN_FABRIC_TYPE_COLUMNS, toAdminFabricType } from '@/lib/fabric-types'

export async function readAdminFabricTypes(supabase) {
  const { data, error } = await supabase
    .from('fabric_types')
    .select(ADMIN_FABRIC_TYPE_COLUMNS)
    .order('position', { ascending: true })
    .order('name_en', { ascending: true })
  if (error) throw error
  return (data || []).map(toAdminFabricType).filter(Boolean)
}
