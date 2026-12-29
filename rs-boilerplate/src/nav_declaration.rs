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
use primebrick_dal_pg::meta::PrimebrickEntity;

use crate::entities::TestItemEntity;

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

/// Wire-shaped entity decl projections for the nav derivation — projected
/// from the SAME declarations that serve the routes, never a restated
/// inventory: the physical table is the macro-emitted truth, the meta is
/// the entity's merged wire object (the derivation reads meta.columns for
/// the create form fields — an empty meta starves the create surface,
/// measured 2026-12-28), the permissions are the route declaration's own
/// sentinels. Facets absent mean a standard entity.
pub fn nav_decls() -> Vec<Value> {
    let perms = |list: &[&str]| Value::Array(list.iter().map(|s| Value::string(*s)).collect());
    vec![Value::object([
        ("entity_name".to_string(), Value::string("test_item")),
        (
            "service".to_string(),
            Value::object([(
                "table_name".to_string(),
                Value::string(TestItemEntity::META.table),
            )]),
        ),
        (
            "permissions".to_string(),
            Value::object([
                ("list".to_string(), perms(&crate::service_routes::READ_PERMS)),
                ("create".to_string(), perms(&crate::service_routes::WRITE_PERMS)),
            ]),
        ),
        ("meta".to_string(), crate::entities::test_item_meta()),
    ])]
}
