// Auto-generated Supabase database types.
// Extended for Excel parity migrations 008 and 009

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          name: string
          nik: string
          role: 'staff' | 'admin' | 'user-desktop' | 'admin-pc' | 'super-admin'
          approved: boolean
          comp_code: string | null
          created_at: string
        }
        Insert: {
          id: string
          name: string
          nik: string
          role?: 'staff' | 'admin' | 'user-desktop' | 'admin-pc' | 'super-admin'
          approved?: boolean
          comp_code?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          name?: string
          nik?: string
          role?: 'staff' | 'admin' | 'user-desktop' | 'admin-pc' | 'super-admin'
          approved?: boolean
          comp_code?: string | null
          created_at?: string
        }
      }
      locators: {
        Row: {
          id: string
          code: string
          description: string | null
          created_at: string
          updated_at: string
          deleted_at: string | null
          max_capacity: number
        }
        Insert: {
          id?: string
          code: string
          description?: string | null
          created_at?: string
          updated_at?: string
          deleted_at?: string | null
          max_capacity?: number
        }
        Update: {
          id?: string
          code?: string
          description?: string | null
          created_at?: string
          updated_at?: string
          deleted_at?: string | null
          max_capacity?: number
        }
      }
      items: {
        Row: {
          id: string
          locator_id: string
          item_name: string
          qty: number
          unique_id: string | null
          is_manual: boolean
          md_date: string | null
          user_nik: string | null
          user_name: string | null
          status: 'in_storage' | 'dispatched' | 'transferred'
          dispatched_at: string | null
          dispatched_by: string | null
          dispatch_note: string | null
          keterangan: string | null
          throw_reason: string | null
          created_at: string
          updated_at: string
          deleted_at: string | null
        }
        Insert: {
          id?: string
          locator_id: string
          item_name: string
          qty: number
          unique_id?: string | null
          is_manual?: boolean
          md_date?: string | null
          user_nik?: string | null
          user_name?: string | null
          status?: 'in_storage' | 'dispatched' | 'transferred'
          dispatched_at?: string | null
          dispatched_by?: string | null
          dispatch_note?: string | null
          keterangan?: string | null
          throw_reason?: string | null
          created_at?: string
          updated_at?: string
          deleted_at?: string | null
        }
        Update: {
          id?: string
          locator_id?: string
          item_name?: string
          qty?: number
          unique_id?: string | null
          is_manual?: boolean
          md_date?: string | null
          user_nik?: string | null
          user_name?: string | null
          status?: 'in_storage' | 'dispatched' | 'transferred'
          dispatched_at?: string | null
          dispatched_by?: string | null
          dispatch_note?: string | null
          keterangan?: string | null
          throw_reason?: string | null
          created_at?: string
          updated_at?: string
          deleted_at?: string | null
        }
      }
      parts_master: {
        Row: {
          part: string
          description: string | null
          color: string | null
          qty: number
          from_loc: string | null
          to_loc: string | null
          packing: string | null
          workcentre: string | null
          countpoint: boolean
          include: boolean
          needs_md: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          part: string
          description?: string | null
          color?: string | null
          qty?: number
          from_loc?: string | null
          to_loc?: string | null
          packing?: string | null
          workcentre?: string | null
          countpoint?: boolean
          include?: boolean
          needs_md?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          part?: string
          description?: string | null
          color?: string | null
          qty?: number
          from_loc?: string | null
          to_loc?: string | null
          packing?: string | null
          workcentre?: string | null
          countpoint?: boolean
          include?: boolean
          needs_md?: boolean
          created_at?: string
          updated_at?: string
        }
      }
      inventory_lot: {
        Row: {
          id: string
          locator_id: string
          part: string | null
          item_name: string
          qty: number
          unique_code: string | null
          is_manual: boolean
          md_date: string | null
          status: string
          keterangan: string | null
          user_nik: string | null
          user_name: string | null
          created_by: string | null
          occurred_at: string
          created_at: string
          updated_at: string
          deleted_at: string | null
        }
        Insert: {
          id?: string
          locator_id: string
          part?: string | null
          item_name: string
          qty: number
          unique_code?: string | null
          is_manual?: boolean
          md_date?: string | null
          status?: string
          keterangan?: string | null
          user_nik?: string | null
          user_name?: string | null
          created_by?: string | null
          occurred_at?: string
          created_at?: string
          updated_at?: string
          deleted_at?: string | null
        }
        Update: {
          id?: string
          locator_id?: string
          part?: string | null
          item_name?: string
          qty?: number
          unique_code?: string | null
          is_manual?: boolean
          md_date?: string | null
          status?: string
          keterangan?: string | null
          user_nik?: string | null
          user_name?: string | null
          created_by?: string | null
          occurred_at?: string
          created_at?: string
          updated_at?: string
          deleted_at?: string | null
        }
      }
      labels: {
        Row: {
          id: string
          unique_code: string
          part: string
          qty: number
          md_date: string | null
          print_type: 'thermal' | 'a4'
          recreated_from: string | null
          created_by: string | null
          created_at: string
          payload: string | null
          mode: 'Normal' | 'RE'
          station_code: string | null
          batch_id: string | null
          print_status: 'created' | 'sent' | 'failed' | 'cancelled'
          error_message: string | null
          printed_at: string | null
          printer_name: string | null
          month_label: string | null
          from_loc: string | null
          to_loc: string | null
        }
        Insert: {
          id?: string
          unique_code: string
          part: string
          qty: number
          md_date?: string | null
          print_type?: 'thermal' | 'a4'
          recreated_from?: string | null
          created_by?: string | null
          created_at?: string
          payload?: string | null
          mode?: 'Normal' | 'RE'
          station_code?: string | null
          batch_id?: string | null
          print_status?: 'created' | 'sent' | 'failed' | 'cancelled'
          error_message?: string | null
          printed_at?: string | null
          printer_name?: string | null
          month_label?: string | null
          from_loc?: string | null
          to_loc?: string | null
        }
        Update: {
          id?: string
          unique_code?: string
          part?: string
          qty?: number
          md_date?: string | null
          print_type?: 'thermal' | 'a4'
          recreated_from?: string | null
          created_by?: string | null
          created_at?: string
          payload?: string | null
          mode?: 'Normal' | 'RE'
          station_code?: string | null
          batch_id?: string | null
          print_status?: 'created' | 'sent' | 'failed' | 'cancelled'
          error_message?: string | null
          printed_at?: string | null
          printer_name?: string | null
          month_label?: string | null
          from_loc?: string | null
          to_loc?: string | null
        }
      }
      scan_pending: {
        Row: {
          id: string
          locator_code: string | null
          locator_id: string | null
          part: string | null
          description: string | null
          qty: number
          unique_code: string
          mode: string | null
          parse_version: 'canonical' | 'legacy'
          label_id: string | null
          status: 'pending' | 'committed' | 'failed'
          error: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          locator_code?: string | null
          locator_id?: string | null
          part?: string | null
          description?: string | null
          qty: number
          unique_code: string
          mode?: string | null
          parse_version?: 'canonical' | 'legacy'
          label_id?: string | null
          status?: 'pending' | 'committed' | 'failed'
          error?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          locator_code?: string | null
          locator_id?: string | null
          part?: string | null
          description?: string | null
          qty?: number
          unique_code?: string
          mode?: string | null
          parse_version?: 'canonical' | 'legacy'
          label_id?: string | null
          status?: 'pending' | 'committed' | 'failed'
          error?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
      }
      trx_current: {
        Row: {
          id: string
          part: string | null
          qty: number
          unique_code: string | null
          locator: string
          mode: string | null
          label_id: string | null
          lot_id: string | null
          occurred_at: string
          created_by: string | null
          created_at: string
          archived_at: string | null
        }
        Insert: {
          id?: string
          part?: string | null
          qty: number
          unique_code?: string | null
          locator: string
          mode?: string | null
          label_id?: string | null
          lot_id?: string | null
          occurred_at?: string
          created_by?: string | null
          created_at?: string
          archived_at?: string | null
        }
        Update: {
          id?: string
          part?: string | null
          qty?: number
          unique_code?: string | null
          locator?: string
          mode?: string | null
          label_id?: string | null
          lot_id?: string | null
          occurred_at?: string
          created_by?: string | null
          created_at?: string
          archived_at?: string | null
        }
      }
      out_prepare: {
        Row: {
          id: string
          trx_id: string
          part: string | null
          qty: number
          unique_code: string
          locator: string
          occurred_at: string
        }
        Insert: {
          id?: string
          trx_id: string
          part?: string | null
          qty: number
          unique_code: string
          locator?: string
          occurred_at?: string
        }
        Update: {
          id?: string
          trx_id?: string
          part?: string | null
          qty?: number
          unique_code?: string
          locator?: string
          occurred_at?: string
        }
      }
      throw_allocation: {
        Row: {
          id: string
          trx_id: string
          lot_id: string
          qty: number
          cumulative_qty: number
          created_at: string
        }
        Insert: {
          id?: string
          trx_id: string
          lot_id: string
          qty: number
          cumulative_qty: number
          created_at?: string
        }
        Update: {
          id?: string
          trx_id?: string
          lot_id?: string
          qty?: number
          cumulative_qty?: number
          created_at?: string
        }
      }
      log_entry: {
        Row: {
          id: string
          event_type: string
          ref_trx_id: string | null
          ref_outbound_id: string | null
          ref_relocation_id: string | null
          week_ending: string
          payload: Json
          occurred_at: string
          created_by: string | null
          archived_at: string | null
        }
        Insert: {
          id?: string
          event_type: string
          ref_trx_id?: string | null
          ref_outbound_id?: string | null
          ref_relocation_id?: string | null
          week_ending: string
          payload?: Json
          occurred_at?: string
          created_by?: string | null
          archived_at?: string | null
        }
        Update: {
          id?: string
          event_type?: string
          ref_trx_id?: string | null
          ref_outbound_id?: string | null
          ref_relocation_id?: string | null
          week_ending?: string
          payload?: Json
          occurred_at?: string
          created_by?: string | null
          archived_at?: string | null
        }
      }
      log_archive: {
        Row: {
          id: string
          week_ending: string
          log_entry_id: string
          archived_at: string
        }
        Insert: {
          id?: string
          week_ending: string
          log_entry_id: string
          archived_at?: string
        }
        Update: {
          id?: string
          week_ending?: string
          log_entry_id?: string
          archived_at?: string
        }
      }
      output_archive: {
        Row: {
          id: string
          week_ending: string
          trx_id: string
          archived_at: string
        }
        Insert: {
          id?: string
          week_ending: string
          trx_id: string
          archived_at?: string
        }
        Update: {
          id?: string
          week_ending?: string
          trx_id?: string
          archived_at?: string
        }
      }
      outbound_transactions: {
        Row: {
          id: string
          item_id: string
          locator_id: string
          item_name: string
          qty: number
          unique_id: string | null
          md_date: string | null
          is_expired: boolean
          order_number: string | null
          destination: string | null
          note: string | null
          user_nik: string
          user_name: string
          trx_id: string | null
          lot_id: string | null
          part: string | null
          unique_code: string | null
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          item_id: string
          locator_id: string
          item_name: string
          qty: number
          unique_id?: string | null
          md_date?: string | null
          is_expired?: boolean
          order_number?: string | null
          destination?: string | null
          note?: string | null
          user_nik: string
          user_name: string
          trx_id?: string | null
          lot_id?: string | null
          part?: string | null
          unique_code?: string | null
          created_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          item_id?: string
          locator_id?: string
          item_name?: string
          qty?: number
          unique_id?: string | null
          md_date?: string | null
          is_expired?: boolean
          order_number?: string | null
          destination?: string | null
          note?: string | null
          user_nik?: string
          user_name?: string
          trx_id?: string | null
          lot_id?: string | null
          part?: string | null
          unique_code?: string | null
          created_by?: string | null
          created_at?: string
        }
      }
      item_relocations: {
        Row: {
          id: string
          item_id: string
          from_locator_id: string
          to_locator_id: string
          item_name: string
          unique_id: string | null
          qty: number
          user_nik: string
          user_name: string
          note: string | null
          trx_id: string | null
          lot_id: string | null
          part: string | null
          unique_code: string | null
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          item_id: string
          from_locator_id: string
          to_locator_id: string
          item_name: string
          unique_id?: string | null
          qty: number
          user_nik: string
          user_name: string
          note?: string | null
          trx_id?: string | null
          lot_id?: string | null
          part?: string | null
          unique_code?: string | null
          created_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          item_id?: string
          from_locator_id?: string
          to_locator_id?: string
          item_name?: string
          unique_id?: string | null
          qty?: number
          user_nik?: string
          user_name?: string
          note?: string | null
          trx_id?: string | null
          lot_id?: string | null
          part?: string | null
          unique_code?: string | null
          created_by?: string | null
          created_at?: string
        }
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      set_updated_at: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      stamp_attribution: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      admin_set_user: {
        Args: { user_id: string; approved: boolean; role: 'staff' | 'admin' | 'user-desktop' | 'admin-pc' | 'super-admin' }
        Returns: undefined
      }
      admin_delete_locator: {
        Args: { locator_id: string }
        Returns: undefined
      }
      admin_delete_user: {
        Args: { target_user_id: string }
        Returns: undefined
      }
      admin_set_comp_code: {
        Args: { target_user_id: string; p_comp_code: string }
        Returns: string | null
      }
      get_locator_summary: {
        Args: Record<PropertyKey, never>
        Returns: Array<{
          id: string
          code: string
          description: string | null
          item_count: number
          total_qty: number
          last_item_name: string | null
          last_updated: string
          expired_count: number
          manual_count: number
          max_capacity: number
          used_capacity: number
          available_capacity: number
        }>
      }
      dispatch_item: {
        Args: {
          p_item_id: string
          p_qty: number
          p_order_number: string | null
          p_destination: string | null
          p_note: string | null
        }
        Returns: undefined
      }
      relocate_item: {
        Args: {
          p_item_id: string
          p_to_locator_id: string
          p_qty: number
          p_note: string | null
        }
        Returns: undefined
      }
      scan_item: {
        Args: {
          p_locator_id: string
          p_item_name: string
          p_qty: number
          p_md_date?: string | null
          p_unique?: string | null
        }
        Returns: Database['public']['Tables']['items']['Row']
      }
      create_manual_item: {
        Args: {
          p_locator_id: string
          p_item_name: string
          p_qty: number
          p_md_date?: string | null
        }
        Returns: Database['public']['Tables']['items']['Row']
      }
      set_locator_capacity: {
        Args: { p_locator_id: string; p_max_capacity: number }
        Returns: undefined
      }
      get_monitoring_events: {
        Args: { p_from: string; p_to: string }
        Returns: Array<{
          operational_date: string
          shift: number
          event_type: 'IN' | 'MOVE' | 'OUT' | 'RE' | 'THROW'
          total_qty: number
          total_events: number
        }>
      }
      find_active_item_by_unique: {
        Args: { p_unique: string }
        Returns: Array<{
          source: string
          item_id: string | null
          locator_id: string | null
          locator_code: string | null
          item_name: string | null
          qty: number | null
          unique_code: string | null
        }>
      }
      current_week_ending: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      create_scan_pending: {
        Args: {
          p_locator: string
          p_part: string
          p_qty: number
          p_unique_code: string
          p_locator_id?: string | null
          p_description?: string | null
          p_mode?: string | null
          p_parse_version?: string
          p_label_id?: string | null
        }
        Returns: string
      }
      submit_scan: {
        Args: { p_pending_id: string }
        Returns: string | null
      }
      submit_out_scan: {
        Args: {
          p_part: string
          p_qty: number
          p_unique?: string | null
          p_locator_id?: string | null
        }
        Returns: string
      }
      throw_lot: {
        Args: { p_part: string; p_total_qty: number; p_unique_code: string | null }
        Returns: undefined
      }
      mark_item_throw: {
        Args: { p_item_id: string; p_note?: string | null }
        Returns: string
      }
      get_inventory_listing: {
        Args: Record<string, never>
        Returns: Array<{
          id: string
          locator: string | null
          part: string
          description: string
          qty: number
          keterangan: string | null
          unique_code: string | null
          md_date: string | null
          is_manual: boolean
          created_at: string
        }>
      }
      archive_week: {
        Args: { p_week_ending: string }
        Returns: undefined
      }
      get_inventory_lots: {
        Args: { p_locator: string | null; p_part: string | null }
        Returns: Array<{
          id: string
          locator: string
          part: string | null
          description: string | null
          qty: number
          md: string | null
          unique_code: string | null
          is_manual: boolean
          status: string
        }>
      }
      get_log_rows: {
        Args: { p_from: string | null; p_to: string | null }
        Returns: Array<{
          id: string
          part: string | null
          qty: number | null
          unique: string | null
          locator: string | null
          time: string | null
          status: string
          week: string
        }>
      }
      record_label: {
        Args: {
          p_part: string
          p_qty: number
          p_print_type: string
          p_mode: string
        }
        Returns: undefined
      }
      create_print_labels: {
        Args: { p_station_code: string; p_items: unknown[] }
        Returns: Array<Database['public']['Tables']['labels']['Row']>
      }
      update_print_label_status: {
        Args: { p_batch_id: string; p_printer_name: string; p_failed_unique_codes?: string[] }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
    }
  }
}
