//! The boilerplate module's nav self-declaration — mirror of py-boilerplate
//! nav_declaration.py: persisted into service_registry.endpoints.nav at
//! registration, merged with the DERIVED entity leaves first — the final
//! tree is never hand-written here.
//!
//! `part_of === 'system'` => route prefix two-segment `/system/boilerplate`,
//! access namespace `access.system.boilerplate` — the enrollment validator
//! derives both and requires exact carriage. Entity nav is DERIVED, never
//! hand-written; authored leaves are cosmetic override carriers only
//! (icon/label/order/default merge onto the derived leaf by href). Exactly
//! one leaf flags default:true — the derivation never invents defaults.

use primebrick_core::{Value, ext_json_parse};

pub fn boilerplate_nav() -> Value {
    ext_json_parse(r#"{
      "route_prefixes": ["/system/boilerplate"],
      "access": "access.system.boilerplate",
      "nav": [
        {
          "id": "test_items",
          "label_key": "boilerplate.test_items.nav",
          "href": "/system/boilerplate/test_items",
          "icon": "package",
          "default": true
        }
      ],
      "routes": []
    }"#).expect("boilerplate nav declaration is literal-authored — a parse failure is a compile-time class bug")
}

/// Wire-shaped entity decl projections for the nav derivation — pure data
/// projected from the SAME declarations that serve the routes (entity name,
/// physical table, meta), never a second inventory. The derivation reads
/// service.table_name for the leaf identity and meta.navigation for group
/// placement; facets absent mean a standard entity.
pub fn nav_decls() -> Vec<Value> {
    vec![
        ext_json_parse(
            r#"{
      "entity_name": "test_item",
      "service": {"table_name": "test_items"},
      "meta": {}
    }"#,
        )
        .expect("nav decl projection is literal-authored"),
    ]
}
