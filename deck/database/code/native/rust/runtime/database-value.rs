// Runtime SQL parameter boxing, decoding, and row access for Rust.
// Reached only through `@tree/database/value`.
mod database_value {
    use std::any::Any;
    use std::cell::RefCell;
    use std::rc::Rc;

    pub fn error_text(problem: Rc<dyn Any>) -> String {
        if let Some(s) = problem.downcast_ref::<String>() {
            s.clone()
        } else if let Some(s) = problem.downcast_ref::<&'static str>() {
            (*s).to_string()
        } else if let Some(n) = problem.downcast_ref::<i64>() {
            n.to_string()
        } else if let Some(f) = problem.downcast_ref::<f64>() {
            f.to_string()
        } else if let Some(b) = problem.downcast_ref::<bool>() {
            b.to_string()
        } else {
            format!("{:?}", problem)
        }
    }

    pub fn box_text(value: String) -> Rc<dyn Any> {
        Rc::new(value)
    }

    pub fn box_number(value: i64) -> Rc<dyn Any> {
        Rc::new(value)
    }

    pub fn box_float(value: f64) -> Rc<dyn Any> {
        Rc::new(value)
    }

    pub fn box_boolean_int(value: bool) -> Rc<dyn Any> {
        Rc::new(if value { 1_i64 } else { 0_i64 })
    }

    pub fn box_boolean_native(value: bool) -> Rc<dyn Any> {
        Rc::new(value)
    }

    pub fn box_bytes(value: Vec<u8>) -> Rc<dyn Any> {
        Rc::new(value)
    }

    pub fn box_uuid(value: String) -> Rc<dyn Any> {
        Rc::new(("uuid", value))
    }

    pub fn box_jsonb(value: String) -> Rc<dyn Any> {
        Rc::new(("jsonb", value))
    }

    pub fn box_timestamp(value: String) -> Rc<dyn Any> {
        Rc::new(("timestamp", value))
    }

    pub fn box_text_array(value: Rc<RefCell<Vec<String>>>) -> Rc<dyn Any> {
        Rc::new(("text_array", value.borrow().clone()))
    }

    pub fn box_uuid_array(value: Rc<RefCell<Vec<String>>>) -> Rc<dyn Any> {
        Rc::new(("uuid_array", value.borrow().clone()))
    }

    pub fn box_null() -> Rc<dyn Any> {
        Rc::new(())
    }

    pub fn sql_kind(value: Rc<dyn Any>) -> String {
        if value.downcast_ref::<()>().is_some() {
            "null".to_string()
        } else if value.downcast_ref::<String>().is_some() {
            "text".to_string()
        } else if let Some((tag, _)) = value.downcast_ref::<(&'static str, String)>() {
            (*tag).to_string()
        } else if let Some((tag, _)) = value.downcast_ref::<(&'static str, Vec<String>)>() {
            if *tag == "uuid_array" { "uuid-array".to_string() } else { "text-array".to_string() }
        } else if value.downcast_ref::<Vec<String>>().is_some() {
            "text-array".to_string()
        } else if value.downcast_ref::<bool>().is_some() {
            "boolean".to_string()
        } else if value.downcast_ref::<i64>().is_some() {
            "number".to_string()
        } else if value.downcast_ref::<f64>().is_some() {
            "float".to_string()
        } else if value.downcast_ref::<Vec<u8>>().is_some() {
            "bytes".to_string()
        } else {
            "null".to_string()
        }
    }

    pub fn sql_as_text(value: Rc<dyn Any>) -> String {
        if let Some(s) = value.downcast_ref::<String>() {
            s.clone()
        } else if let Some((_, s)) = value.downcast_ref::<(&'static str, String)>() {
            s.clone()
        } else if let Some(n) = value.downcast_ref::<i64>() {
            n.to_string()
        } else if let Some(f) = value.downcast_ref::<f64>() {
            f.to_string()
        } else if let Some(b) = value.downcast_ref::<bool>() {
            b.to_string()
        } else {
            String::new()
        }
    }

    pub fn sql_as_number(value: Rc<dyn Any>) -> i64 {
        if let Some(n) = value.downcast_ref::<i64>() {
            *n
        } else if let Some(f) = value.downcast_ref::<f64>() {
            *f as i64
        } else if let Some(b) = value.downcast_ref::<bool>() {
            if *b { 1_i64 } else { 0_i64 }
        } else if let Some(s) = value.downcast_ref::<String>() {
            s.trim().parse::<i64>().unwrap_or(0_i64)
        } else {
            0_i64
        }
    }

    pub fn sql_as_float(value: Rc<dyn Any>) -> f64 {
        if let Some(f) = value.downcast_ref::<f64>() {
            *f
        } else if let Some(n) = value.downcast_ref::<i64>() {
            *n as f64
        } else if let Some(s) = value.downcast_ref::<String>() {
            s.trim().parse::<f64>().unwrap_or(0.0_f64)
        } else {
            0.0_f64
        }
    }

    pub fn sql_as_boolean(value: Rc<dyn Any>) -> bool {
        if let Some(b) = value.downcast_ref::<bool>() {
            *b
        } else if let Some(n) = value.downcast_ref::<i64>() {
            *n != 0
        } else if let Some(s) = value.downcast_ref::<String>() {
            matches!(s.as_str(), "true" | "t" | "1")
        } else {
            false
        }
    }

    pub fn sql_as_bytes(value: Rc<dyn Any>) -> Vec<u8> {
        if let Some(b) = value.downcast_ref::<Vec<u8>>() {
            b.clone()
        } else {
            Vec::new()
        }
    }

    pub fn sql_as_text_list(value: Rc<dyn Any>) -> Rc<RefCell<Vec<String>>> {
        if let Some((_, items)) = value.downcast_ref::<(&'static str, Vec<String>)>() {
            Rc::new(RefCell::new(items.clone()))
        } else if let Some(items) = value.downcast_ref::<Vec<String>>() {
            Rc::new(RefCell::new(items.clone()))
        } else {
            Rc::new(RefCell::new(Vec::new()))
        }
    }

    pub fn row_keys(raw: Rc<dyn Any>) -> Rc<RefCell<Vec<String>>> {
        let keys: Vec<String> = match raw.downcast_ref::<Vec<(String, Rc<dyn Any>)>>() {
            Some(entries) => entries.iter().map(|(k, _)| k.clone()).collect(),
            None => Vec::new(),
        };
        Rc::new(RefCell::new(keys))
    }

    pub fn row_get(raw: Rc<dyn Any>, key: String) -> Rc<dyn Any> {
        match raw.downcast_ref::<Vec<(String, Rc<dyn Any>)>>() {
            Some(entries) => entries
                .iter()
                .find(|(k, _)| k.as_str() == key.as_str())
                .map(|(_, v)| v.clone())
                .unwrap_or_else(|| Rc::new(()) as Rc<dyn Any>),
            None => Rc::new(()) as Rc<dyn Any>,
        }
    }

    pub fn is_present(value: Rc<dyn Any>) -> bool {
        value.downcast_ref::<()>().is_none()
    }
}
