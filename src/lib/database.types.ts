export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      app_settings: {
        Row: {
          company_name: string
          created_at: string
          logo_path: string | null
          owner_id: string
          phone: string
          starter_data_created_at: string | null
          updated_at: string
        }
        Insert: {
          company_name?: string
          created_at?: string
          logo_path?: string | null
          owner_id?: string
          phone?: string
          starter_data_created_at?: string | null
          updated_at?: string
        }
        Update: {
          company_name?: string
          created_at?: string
          logo_path?: string | null
          owner_id?: string
          phone?: string
          starter_data_created_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      client_payments: {
        Row: {
          amount: number
          cancel_reason: string
          cancelled_at: string | null
          comment: string
          created_at: string
          date: string
          id: string
          object_id: string
          owner_id: string
          updated_at: string
        }
        Insert: {
          amount: number
          cancel_reason?: string
          cancelled_at?: string | null
          comment?: string
          created_at?: string
          date: string
          id?: string
          object_id: string
          owner_id?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          cancel_reason?: string
          cancelled_at?: string | null
          comment?: string
          created_at?: string
          date?: string
          id?: string
          object_id?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_payments_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_payments_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "v_object_summary"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          address: string
          archived_at: string | null
          created_at: string
          id: string
          name: string
          notes: string
          owner_id: string
          phone: string
          phone_extra: string
          updated_at: string
        }
        Insert: {
          address?: string
          archived_at?: string | null
          created_at?: string
          id?: string
          name: string
          notes?: string
          owner_id?: string
          phone?: string
          phone_extra?: string
          updated_at?: string
        }
        Update: {
          address?: string
          archived_at?: string | null
          created_at?: string
          id?: string
          name?: string
          notes?: string
          owner_id?: string
          phone?: string
          phone_extra?: string
          updated_at?: string
        }
        Relationships: []
      }
      estimate_lines: {
        Row: {
          amount: number
          category_id: string | null
          created_at: string
          id: string
          item_id: string | null
          name: string
          object_id: string
          owner_id: string
          price: number | null
          qty: number | null
          section: string
          sort: number
          unit: string
          updated_at: string
        }
        Insert: {
          amount?: number
          category_id?: string | null
          created_at?: string
          id?: string
          item_id?: string | null
          name?: string
          object_id: string
          owner_id?: string
          price?: number | null
          qty?: number | null
          section: string
          sort?: number
          unit?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          category_id?: string | null
          created_at?: string
          id?: string
          item_id?: string | null
          name?: string
          object_id?: string
          owner_id?: string
          price?: number | null
          qty?: number | null
          section?: string
          sort?: number
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "estimate_lines_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "estimate_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "estimate_lines_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "estimate_lines_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "v_object_summary"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_categories: {
        Row: {
          created_at: string
          id: string
          is_hidden: boolean
          name: string
          owner_id: string
          requires_title: boolean
          sort: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_hidden?: boolean
          name: string
          owner_id?: string
          requires_title?: boolean
          sort?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_hidden?: boolean
          name?: string
          owner_id?: string
          requires_title?: boolean
          sort?: number
          updated_at?: string
        }
        Relationships: []
      }
      expenses: {
        Row: {
          amount: number
          cancel_reason: string
          cancelled_at: string | null
          category_id: string | null
          category_name: string
          comment: string
          created_at: string
          date: string
          id: string
          object_id: string | null
          owner_id: string
          title: string
          updated_at: string
        }
        Insert: {
          amount: number
          cancel_reason?: string
          cancelled_at?: string | null
          category_id?: string | null
          category_name?: string
          comment?: string
          created_at?: string
          date: string
          id?: string
          object_id?: string | null
          owner_id?: string
          title?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          cancel_reason?: string
          cancelled_at?: string | null
          category_id?: string | null
          category_name?: string
          comment?: string
          created_at?: string
          date?: string
          id?: string
          object_id?: string | null
          owner_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "v_object_summary"
            referencedColumns: ["id"]
          },
        ]
      }
      items: {
        Row: {
          archived_at: string | null
          avg_cost: number | null
          created_at: string
          default_sale_price: number | null
          group_name: string
          id: string
          last_purchase_price: number | null
          min_stock: number | null
          name: string
          notes: string
          owner_id: string
          stock_qty: number
          stock_value: number
          unit_id: string
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          avg_cost?: number | null
          created_at?: string
          default_sale_price?: number | null
          group_name?: string
          id?: string
          last_purchase_price?: number | null
          min_stock?: number | null
          name: string
          notes?: string
          owner_id?: string
          stock_qty?: number
          stock_value?: number
          unit_id: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          avg_cost?: number | null
          created_at?: string
          default_sale_price?: number | null
          group_name?: string
          id?: string
          last_purchase_price?: number | null
          min_stock?: number | null
          name?: string
          notes?: string
          owner_id?: string
          stock_qty?: number
          stock_value?: number
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "items_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      object_photos: {
        Row: {
          caption: string
          created_at: string
          id: string
          object_id: string
          owner_id: string
          stage: string
          storage_path: string
          updated_at: string
        }
        Insert: {
          caption?: string
          created_at?: string
          id?: string
          object_id: string
          owner_id?: string
          stage: string
          storage_path: string
          updated_at?: string
        }
        Update: {
          caption?: string
          created_at?: string
          id?: string
          object_id?: string
          owner_id?: string
          stage?: string
          storage_path?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "object_photos_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "object_photos_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "v_object_summary"
            referencedColumns: ["id"]
          },
        ]
      }
      object_statuses: {
        Row: {
          created_at: string
          id: string
          is_completed: boolean
          is_hidden: boolean
          name: string
          owner_id: string
          sort: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_completed?: boolean
          is_hidden?: boolean
          name: string
          owner_id?: string
          sort?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_completed?: boolean
          is_hidden?: boolean
          name?: string
          owner_id?: string
          sort?: number
          updated_at?: string
        }
        Relationships: []
      }
      objects: {
        Row: {
          address: string
          archived_at: string | null
          client_id: string
          completed_at: string | null
          created_at: string
          estimate_approved_at: string | null
          estimate_changed_at: string | null
          facade_area_m2: number | null
          final_expenses_cost: number | null
          final_materials_cost: number | null
          final_price: number | null
          final_profit: number | null
          id: string
          name: string
          owner_id: string
          price: number | null
          start_date: string | null
          status_id: string | null
          updated_at: string
          work_notes: string
        }
        Insert: {
          address: string
          archived_at?: string | null
          client_id: string
          completed_at?: string | null
          created_at?: string
          estimate_approved_at?: string | null
          estimate_changed_at?: string | null
          facade_area_m2?: number | null
          final_expenses_cost?: number | null
          final_materials_cost?: number | null
          final_price?: number | null
          final_profit?: number | null
          id?: string
          name: string
          owner_id?: string
          price?: number | null
          start_date?: string | null
          status_id?: string | null
          updated_at?: string
          work_notes?: string
        }
        Update: {
          address?: string
          archived_at?: string | null
          client_id?: string
          completed_at?: string | null
          created_at?: string
          estimate_approved_at?: string | null
          estimate_changed_at?: string | null
          facade_area_m2?: number | null
          final_expenses_cost?: number | null
          final_materials_cost?: number | null
          final_price?: number | null
          final_profit?: number | null
          id?: string
          name?: string
          owner_id?: string
          price?: number | null
          start_date?: string | null
          status_id?: string | null
          updated_at?: string
          work_notes?: string
        }
        Relationships: [
          {
            foreignKeyName: "objects_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objects_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "object_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
      operation_history: {
        Row: {
          action: string
          changed_at: string
          id: string
          new_values: Json
          old_values: Json
          owner_id: string
          record_id: string
          source: string
          table_name: string
        }
        Insert: {
          action: string
          changed_at?: string
          id?: string
          new_values: Json
          old_values: Json
          owner_id: string
          record_id: string
          source?: string
          table_name: string
        }
        Update: {
          action?: string
          changed_at?: string
          id?: string
          new_values?: Json
          old_values?: Json
          owner_id?: string
          record_id?: string
          source?: string
          table_name?: string
        }
        Relationships: []
      }
      purchases: {
        Row: {
          cancel_reason: string
          cancelled_at: string | null
          comment: string
          created_at: string
          date: string
          id: string
          item_id: string
          owner_id: string
          qty: number
          seq: number
          total: number
          unit_cost: number
          updated_at: string
        }
        Insert: {
          cancel_reason?: string
          cancelled_at?: string | null
          comment?: string
          created_at?: string
          date: string
          id?: string
          item_id: string
          owner_id?: string
          qty: number
          seq?: number
          total: number
          unit_cost: number
          updated_at?: string
        }
        Update: {
          cancel_reason?: string
          cancelled_at?: string | null
          comment?: string
          created_at?: string
          date?: string
          id?: string
          item_id?: string
          owner_id?: string
          qty?: number
          seq?: number
          total?: number
          unit_cost?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchases_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_items: {
        Row: {
          cancel_reason: string
          cancelled_at: string | null
          cost: number | null
          created_at: string
          id: string
          item_id: string
          list_amount: number
          list_price: number
          owner_id: string
          qty: number
          revenue: number | null
          sale_id: string
          seq: number
          updated_at: string
        }
        Insert: {
          cancel_reason?: string
          cancelled_at?: string | null
          cost?: number | null
          created_at?: string
          id?: string
          item_id: string
          list_amount: number
          list_price: number
          owner_id?: string
          qty: number
          revenue?: number | null
          sale_id: string
          seq?: number
          updated_at?: string
        }
        Update: {
          cancel_reason?: string
          cancelled_at?: string | null
          cost?: number | null
          created_at?: string
          id?: string
          item_id?: string
          list_amount?: number
          list_price?: number
          owner_id?: string
          qty?: number
          revenue?: number | null
          sale_id?: string
          seq?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_items_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_items_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
      sales: {
        Row: {
          amount_received: number
          buyer_name: string
          cancel_reason: string
          cancelled_at: string | null
          client_id: string | null
          comment: string
          created_at: string
          date: string
          id: string
          list_total: number
          owner_id: string
          updated_at: string
        }
        Insert: {
          amount_received: number
          buyer_name?: string
          cancel_reason?: string
          cancelled_at?: string | null
          client_id?: string | null
          comment?: string
          created_at?: string
          date: string
          id?: string
          list_total?: number
          owner_id?: string
          updated_at?: string
        }
        Update: {
          amount_received?: number
          buyer_name?: string
          cancel_reason?: string
          cancelled_at?: string | null
          client_id?: string | null
          comment?: string
          created_at?: string
          date?: string
          id?: string
          list_total?: number
          owner_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      units: {
        Row: {
          created_at: string
          id: string
          is_hidden: boolean
          name: string
          owner_id: string
          sort: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_hidden?: boolean
          name: string
          owner_id?: string
          sort?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_hidden?: boolean
          name?: string
          owner_id?: string
          sort?: number
          updated_at?: string
        }
        Relationships: []
      }
      usages: {
        Row: {
          cancel_reason: string
          cancelled_at: string | null
          comment: string
          created_at: string
          date: string
          id: string
          item_id: string
          object_id: string
          owner_id: string
          qty: number
          seq: number
          total_cost: number | null
          updated_at: string
        }
        Insert: {
          cancel_reason?: string
          cancelled_at?: string | null
          comment?: string
          created_at?: string
          date: string
          id?: string
          item_id: string
          object_id: string
          owner_id?: string
          qty: number
          seq?: number
          total_cost?: number | null
          updated_at?: string
        }
        Update: {
          cancel_reason?: string
          cancelled_at?: string | null
          comment?: string
          created_at?: string
          date?: string
          id?: string
          item_id?: string
          object_id?: string
          owner_id?: string
          qty?: number
          seq?: number
          total_cost?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "usages_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "usages_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "usages_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "v_object_summary"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      v_object_plan_vs_fact: {
        Row: {
          category_id: string | null
          fact_amount: number | null
          fact_qty: number | null
          item_id: string | null
          key: string | null
          kind: string | null
          object_id: string | null
          one_time_name: string | null
          plan_amount: number | null
          plan_qty: number | null
        }
        Relationships: []
      }
      v_object_summary: {
        Row: {
          address: string | null
          archived_at: string | null
          client_id: string | null
          client_name: string | null
          client_phone: string | null
          completed_at: string | null
          cost_total: number | null
          created_at: string | null
          expected_profit: number | null
          expenses_total: number | null
          id: string | null
          left_to_pay: number | null
          materials_total: number | null
          name: string | null
          owner_id: string | null
          paid: number | null
          payments_count: number | null
          price: number | null
          start_date: string | null
          status_id: string | null
          status_is_completed: boolean | null
          status_name: string | null
        }
        Relationships: [
          {
            foreignKeyName: "objects_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objects_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "object_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
      v_operations: {
        Row: {
          cancel_reason: string | null
          cancelled_at: string | null
          category_id: string | null
          category_key: string | null
          category_name: string | null
          comment: string | null
          date: string | null
          happened_at: string | null
          id: string | null
          item_id: string | null
          item_name: string | null
          kind: string | null
          money_in: number | null
          money_out: number | null
          new_value: number | null
          object_address: string | null
          object_id: string | null
          old_value: number | null
          party_name: string | null
          profit: number | null
          qty: number | null
          revenue: number | null
          source_id: string | null
          source_table: string | null
          stock_in: number | null
          stock_out_objects: number | null
          stock_out_sales: number | null
          title: string | null
        }
        Relationships: []
      }
      v_stock_history: {
        Row: {
          amount: number | null
          buyer: string | null
          cancel_reason: string | null
          cancelled_at: string | null
          comment: string | null
          created_at: string | null
          date: string | null
          id: string | null
          item_id: string | null
          item_name: string | null
          kind: string | null
          object_address: string | null
          object_id: string | null
          owner_id: string | null
          qty: number | null
          sale_id: string | null
          seq: number | null
          unit_cost: number | null
          unit_name: string | null
          used_after: boolean | null
        }
        Relationships: []
      }
    }
    Functions: {
      cancel_purchase: {
        Args: { p_id: string; p_reason: string }
        Returns: undefined
      }
      cancel_sale: {
        Args: { p_id: string; p_reason: string }
        Returns: undefined
      }
      cancel_usage: {
        Args: { p_id: string; p_reason: string }
        Returns: undefined
      }
      check_business_date: { Args: { d: string }; Returns: undefined }
      complete_object: { Args: { p_object_id: string }; Returns: undefined }
      ensure_starter_data: { Args: never; Returns: boolean }
      kyiv_today: { Args: never; Returns: string }
      list_orphan_photo_files: { Args: never; Returns: string[] }
      recost_item: { Args: { p_item_id: string }; Returns: undefined }
      save_purchase: {
        Args: {
          p_comment: string
          p_date: string
          p_id: string
          p_item_id: string
          p_qty: number
          p_unit_cost: number
        }
        Returns: string
      }
      save_sale: {
        Args: {
          p_amount_received: number
          p_buyer_name: string
          p_client_id: string
          p_comment: string
          p_date: string
          p_id: string
          p_is_new: boolean
          p_lines: Json
        }
        Returns: string
      }
      save_usage: {
        Args: {
          p_comment: string
          p_date: string
          p_id: string
          p_item_id: string
          p_object_id: string
          p_qty: number
        }
        Returns: string
      }
      stock_check_item: {
        Args: { p_item_id: string; p_new_link: boolean }
        Returns: undefined
      }
      stock_check_qty: { Args: { p_qty: number }; Returns: undefined }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
