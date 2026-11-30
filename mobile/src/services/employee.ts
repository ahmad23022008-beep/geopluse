import { supabase } from '@/lib/supabase';

export interface EmployeeProfile {
  id: string;
  employee_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  photo_url: string | null;
  department: string;
  position: string;
  role: string;
  office_location: string;
  is_active: boolean;
}

export async function getEmployeeProfile(userId: string): Promise<EmployeeProfile> {
  const { data, error } = await supabase
    .from('employees')
    .select('id, employee_id, full_name, email, phone, photo_url, department, position, role, office_location, is_active')
    .eq('id', userId)
    .single();

  if (error) {
    throw new Error(`Profil karyawan gagal dimuat: ${error.message}`);
  }
  if (!data || data.id !== userId || !data.is_active) {
    throw new Error('Akun tidak memiliki profil karyawan aktif.');
  }

  return data;
}
